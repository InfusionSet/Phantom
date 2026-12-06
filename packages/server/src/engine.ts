import { createHash, randomUUID } from 'node:crypto';
import { ActionError, findAction, validateParams } from './actions.js';
import { DailyLife, type PlannedStep } from './life.js';
import type { NightscoutLink } from './nightscout-link.js';
import type { Direction, SgvEntry, StoredDoc } from './nightscout.js';
import { applySettingsPatch, withDefaults, type Settings } from './settings.js';
import type { JsonStore } from './storage.js';
import { utcOffsetMinutes } from './time.js';
import { APP_NAME, carbTreatment, lifeEvent, plainTreatment } from './treatments.js';

export { APP_NAME, utcOffsetMinutes };

/** One CGM reading Phantom produced, with the plasma glucose behind it. */
export interface Reading {
  date: number;
  sgv: number;
  direction: Direction;
  plasma?: number;
}

/**
 * Something that happened to the patient: a button press or API call (`user`), a disturbance
 * the body drew by itself (`random`), or a step of the daily-life plan (`life`).
 */
export interface PhantomEvent {
  id: string;
  kind: string;
  label: string;
  /** When it starts, ms since epoch. */
  at: number;
  params: Record<string, number | string>;
  /**
   * Told to the loop: written to Nightscout as a carb entry it can use. (An Exercise or Note
   * treatment is logged in Nightscout, but is not this: no loop doses from it.)
   */
  announced: boolean;
  source: 'user' | 'random' | 'life';
  /** Whether the patient model acted on it. */
  applied: boolean;
  /** The model's id for a disturbance or sensor fault, to cancel it by. */
  modelId?: string;
  /** The Nightscout treatment id, for events that were written there. */
  nightscoutId?: string;
  /** The `eventType` it was written to Nightscout with. */
  nightscoutType?: string;
  /** Why an event did not reach Nightscout, if it did not. */
  nightscoutError?: string;
}

/** What the loop has told Nightscout, as the model receives it. */
export interface LoopInputs {
  treatments: StoredDoc[];
  profile: StoredDoc | undefined;
}

export interface ApplyResult {
  applied: boolean;
  modelId?: string;
}

/** A disturbance or sensor event the body or sensor started by itself. */
export interface BodyEvent {
  id: string;
  kind: string;
  at: number;
  params: Record<string, number | string>;
}

/** The patient as the engine drives it; the real one is PatientSimulation. */
export interface Simulation {
  readonly ready: boolean;
  reset(settings: Settings, now: number): void;
  /** Settings changed (patient, variability, insulin source, sensor). */
  configure?(settings: Settings, now: number, loop: LoopInputs): void;
  apply(event: PhantomEvent, now: number, loop: LoopInputs): ApplyResult;
  cancel?(id: string, now: number, loop: LoopInputs): boolean;
  /**
   * Advances the body to `now` and returns the CGM's newest reading (mg/dL; null in a sensor
   * gap), or undefined when there is no new one.
   */
  step(now: number, loop: LoopInputs): { sgv: number | null; plasma?: number } | undefined;
  bodyEvents?(): BodyEvent[];
  save?(): unknown;
  load?(saved: unknown, settings: Settings): boolean;
}

const READINGS_KEEP_MS = 7 * 24 * 3_600_000;
const EVENTS_KEEP = 2000;

/** Trend arrow from the change over the last reading, in mg/dL per minute. */
export function directionFor(perMinute: number): Direction {
  if (!Number.isFinite(perMinute)) return 'NOT COMPUTABLE';
  if (perMinute > 3) return 'DoubleUp';
  if (perMinute > 2) return 'SingleUp';
  if (perMinute > 1) return 'FortyFiveUp';
  if (perMinute >= -1) return 'Flat';
  if (perMinute >= -2) return 'FortyFiveDown';
  if (perMinute >= -3) return 'SingleDown';
  return 'DoubleDown';
}

/** A UUID made from the run and the reading's time, so sending a reading twice changes nothing. */
export function readingIdentifier(seed: number, patient: string, date: number): string {
  const h = createHash('sha1').update(`phantom:${patient}:${seed}:${date}`).digest('hex');
  const variant = ((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

const BODY_LABELS: Record<string, string> = {
  compression: 'Compression low',
  dropout: 'Sensor dropout',
};

export class Engine {
  settings: Settings = withDefaults(undefined);
  private readings: Reading[] = [];
  private events: PhantomEvent[] = [];
  lastTickAt: number | null = null;
  /** The daily-life mode's plans (life.ts). */
  readonly life: DailyLife;

  constructor(
    private readonly store: JsonStore,
    readonly link: NightscoutLink,
    readonly sim: Simulation,
    private readonly timeZone: string,
    private readonly now: () => number = Date.now,
  ) {
    this.life = new DailyLife(store, timeZone);
  }

  async load(): Promise<void> {
    this.settings = withDefaults(await this.store.read<Partial<Settings>>('settings'));
    this.readings = (await this.store.read<Reading[]>('readings')) ?? [];
    this.events = (await this.store.read<PhantomEvent[]>('events')) ?? [];
    await this.link.load();
    await this.life.load();
    const saved = await this.store.read<unknown>('patient');
    if (!(this.sim.load?.(saved, this.settings) ?? false)) {
      this.sim.reset(this.settings, this.now());
    }
  }

  get modelReady(): boolean {
    return this.sim.ready;
  }

  loopInputs(): LoopInputs {
    return { treatments: this.link.getTreatments(), profile: this.link.getProfile() };
  }

  private async saveModel(): Promise<void> {
    const state = this.sim.save?.();
    if (state !== undefined) await this.store.write('patient', state);
  }

  /** One scheduler tick: advance the patient, send its reading, read the loop back. */
  async tick(at: number = this.now()): Promise<void> {
    this.lastTickAt = at;
    const ns = this.settings.nightscout;

    // read first, so a bolus the loop gave since the last tick reaches the patient now
    if (ns.readBack) await this.link.pull();

    if (this.settings.simulation.running) {
      await this.liveDay(at);
      const r = this.sim.step(at, this.loopInputs());
      this.collectBodyEvents();
      if (r !== undefined && r.sgv !== null) {
        const reading = this.addReading(at, r.sgv, r.plasma);
        await this.store.write('readings', this.readings);
        if (ns.upload) await this.link.enqueue([this.toEntry(reading)]);
      }
      await this.saveModel();
    }

    if (ns.upload) await this.link.flush();
  }

  private collectBodyEvents(): void {
    const body = this.sim.bodyEvents?.() ?? [];
    if (body.length === 0) return;
    for (const b of body) {
      this.pushEvent({
        id: randomUUID(),
        kind: b.kind,
        label: findAction(b.kind)?.label ?? BODY_LABELS[b.kind] ?? b.kind,
        at: b.at,
        params: b.params,
        announced: false,
        source: 'random',
        applied: true,
        modelId: b.id,
      });
    }
    void this.store.write('events', this.events);
  }

  private pushEvent(e: PhantomEvent): void {
    this.events.push(e);
    if (this.events.length > EVENTS_KEEP) this.events.splice(0, this.events.length - EVENTS_KEEP);
  }

  private addReading(at: number, sgv: number, plasma: number | undefined): Reading {
    const value = Math.round(Math.min(401, Math.max(39, sgv)));
    const prev = this.readings.at(-1);
    const direction =
      prev === undefined || at - prev.date > 15 * 60_000
        ? 'NONE'
        : directionFor((value - prev.sgv) / ((at - prev.date) / 60_000));
    const reading: Reading = {
      date: at,
      sgv: value,
      direction,
      ...(plasma !== undefined ? { plasma: Math.round(plasma * 10) / 10 } : {}),
    };
    this.readings.push(reading);
    const oldest = at - READINGS_KEEP_MS;
    while ((this.readings[0]?.date ?? Infinity) < oldest) this.readings.shift();
    return reading;
  }

  private patientName(): string {
    const m = this.settings.model;
    return m.preset === 'custom' ? `custom ${m.weight} kg` : m.preset;
  }

  private toEntry(r: Reading): SgvEntry {
    return {
      type: 'sgv',
      sgv: r.sgv,
      date: r.date,
      dateString: new Date(r.date).toISOString(),
      direction: r.direction,
      device: this.settings.nightscout.deviceName,
      app: APP_NAME,
      identifier: readingIdentifier(this.settings.simulation.seed, this.patientName(), r.date),
      utcOffset: utcOffsetMinutes(this.timeZone, r.date),
      simulated: true,
      patient: this.patientName(),
      seed: this.settings.simulation.seed,
    };
  }

  /** A button press or API call. Throws ActionError for an unknown kind or bad params. */
  async act(kind: string, params: Record<string, unknown>): Promise<PhantomEvent> {
    const spec = findAction(kind);
    if (spec === undefined) throw new ActionError(`unknown action "${kind}"`);
    const at = this.now();
    const event: PhantomEvent = {
      id: randomUUID(),
      kind,
      label: spec.label,
      at,
      params: validateParams(spec, params),
      announced: spec.announced,
      source: 'user',
      applied: false,
    };

    if (spec.announced) {
      try {
        event.nightscoutId = await this.link.createTreatment(this.announcement(event));
      } catch (e) {
        event.nightscoutError = e instanceof Error ? e.message : String(e);
      }
    }

    const result = this.sim.apply(event, at, this.loopInputs());
    event.applied = result.applied;
    if (result.modelId !== undefined) event.modelId = result.modelId;
    this.collectBodyEvents();
    this.pushEvent(event);
    await this.store.write('events', this.events);
    await this.saveModel();
    return event;
  }

  /** End a disturbance or sensor fault early, by the model's id. */
  async cancel(modelId: string): Promise<boolean> {
    const ok = this.sim.cancel?.(modelId, this.now(), this.loopInputs()) ?? false;
    if (ok) await this.saveModel();
    return ok;
  }

  /** The Nightscout treatment for an announced event. */
  private announcement(e: PhantomEvent): Record<string, unknown> {
    const notes = `Phantom ${e.label} (${e.id})`;
    if (e.kind === 'meal') {
      return carbTreatment(e.at, e.params['grams'] as number, notes, this.timeZone);
    }
    return plainTreatment('Note', e.at, notes, this.timeZone);
  }

  // ---------------------------------------------------------------- daily life

  /** The daily-life plan for GET /api/life: today's steps and what became of each. */
  lifeView(): Record<string, unknown> {
    return this.life.view(this.settings, this.now());
  }

  /** Carries out the daily-life steps due by `at` (each at its own time), then saves the plan. */
  private async liveDay(at: number): Promise<void> {
    if (!this.settings.life.enabled) return;
    const due = this.life.due(this.settings, at);
    // Saved after each step, so a restart part-way through never carries one out twice.
    for (const step of due) {
      await this.liveStep(step);
      await this.life.save();
    }
    await this.life.save();
  }

  /** One step of the day: to the body, to Phantom's log, and to Nightscout as a person would. */
  private async liveStep(ps: PlannedStep): Promise<PhantomEvent> {
    const plan = lifeEvent(ps, this.settings.life.notes);
    const event: PhantomEvent = {
      id: randomUUID(),
      kind: plan.kind,
      label: ps.step.label,
      at: ps.at,
      params: plan.params,
      announced: plan.announced,
      source: 'life',
      applied: plan.body === undefined,
    };
    if (plan.nightscout !== undefined && (plan.announced || this.link.getStatus().configured)) {
      const doc = plan.nightscout(ps.at, `${plan.note} (${event.id})`, this.timeZone);
      event.nightscoutType = String(doc['eventType']);
      try {
        event.nightscoutId = await this.link.createTreatment(doc);
      } catch (e) {
        event.nightscoutError = e instanceof Error ? e.message : String(e);
      }
    }
    if (plan.body !== undefined) {
      const result = this.sim.apply({ ...event, params: plan.body }, ps.at, this.loopInputs());
      event.applied = result.applied;
      if (result.modelId !== undefined) event.modelId = result.modelId;
    }
    this.collectBodyEvents();
    this.pushEvent(event);
    this.life.done(ps, event.id);
    await this.store.write('events', this.events);
    return event;
  }

  async updateSettings(patch: unknown): Promise<Settings> {
    const prev = this.settings;
    const next = applySettingsPatch(prev, patch);
    this.settings = next;
    await this.store.write('settings', this.settings);
    await this.lifeSettingsChanged(prev, next);
    const changed =
      JSON.stringify(prev.model) !== JSON.stringify(next.model) ||
      prev.simulation.seed !== next.simulation.seed;
    if (changed) {
      if (this.sim.configure) this.sim.configure(next, this.now(), this.loopInputs());
      else if (prev.simulation.seed !== next.simulation.seed) this.sim.reset(next, this.now());
      this.collectBodyEvents();
      await this.saveModel();
    }
    return this.settings;
  }

  /**
   * Switched off: the rest of the day's plan is cancelled. Switched on, or its settings or the
   * seed changed while on: today is planned again from now.
   */
  private async lifeSettingsChanged(prev: Settings, next: Settings): Promise<void> {
    const wasOn = prev.life.enabled;
    const isOn = next.life.enabled;
    // What shapes the plan: everything but the switch and the notes.
    const shape = (s: Settings): string => JSON.stringify({ ...s.life, enabled: 0, notes: 0 });
    const now = this.now();
    if (wasOn && !isOn) {
      this.life.stop();
    } else if (
      isOn &&
      (!wasOn || shape(prev) !== shape(next) || prev.simulation.seed !== next.simulation.seed)
    ) {
      this.life.replan(next, now);
    } else {
      return;
    }
    await this.life.save();
  }

  /** Starts the patient over from the seed, forgetting readings and events. */
  async reset(): Promise<void> {
    this.sim.reset(this.settings, this.now());
    this.readings = [];
    this.events = [];
    await this.store.write('readings', this.readings);
    await this.store.write('events', this.events);
    await this.saveModel();
  }

  getReadings(since = 0): Reading[] {
    return this.readings.filter((r) => r.date >= since);
  }

  getEvents(since = 0): PhantomEvent[] {
    return this.events.filter((e) => e.at >= since);
  }
}
