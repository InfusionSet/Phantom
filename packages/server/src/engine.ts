import { randomUUID } from 'node:crypto';
import { ActionError, findAction, validateParams } from './actions.js';
import type { NightscoutLink } from './nightscout-link.js';
import type { Direction, SgvEntry, StoredDoc } from './nightscout.js';
import { applySettingsPatch, withDefaults, type Settings } from './settings.js';
import type { JsonStore } from './storage.js';

/** One CGM reading Phantom produced. */
export interface Reading {
  date: number;
  sgv: number;
  direction: Direction;
}

/** Something Phantom did to the patient: a button press, an API call, or (later) a random disturbance. */
export interface PhantomEvent {
  id: string;
  kind: string;
  label: string;
  /** When it starts, ms since epoch. */
  at: number;
  params: Record<string, number | string>;
  /** Written to Nightscout, so the loop knows about it. */
  announced: boolean;
  source: 'user' | 'random';
  /** Whether the patient model acted on it (false while the model is a stub). */
  applied: boolean;
  /** The Nightscout treatment id, for announced events that were written. */
  nightscoutId?: string;
  /** Why an announced event did not reach Nightscout, if it did not. */
  nightscoutError?: string;
}

/** What the loop has told Nightscout, as the model receives it. */
export interface LoopInputs {
  treatments: StoredDoc[];
  profile: StoredDoc | undefined;
}

/**
 * The patient. The real one is the model package; until it lands the server runs
 * the stub below, which produces no readings and ignores events.
 */
export interface Simulation {
  /** false for the stub: the UI says the model is not in yet. */
  readonly ready: boolean;
  reset(seed: number, now: number): void;
  apply(event: PhantomEvent): boolean;
  /** Advances the body to `now` and returns the CGM's reading (mg/dL), or undefined for none. */
  step(now: number, loop: LoopInputs): number | undefined;
}

export class StubSimulation implements Simulation {
  readonly ready = false;
  reset(): void {
    // nothing to reset
  }
  apply(): boolean {
    return false;
  }
  step(): number | undefined {
    return undefined;
  }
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

/** Minutes east of UTC for `timeZone` at `date`, as Nightscout's `utcOffset` wants. */
export function utcOffsetMinutes(timeZone: string, date: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(date));
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(date / 1000) * 1000) / 60_000);
}

export class Engine {
  settings: Settings = withDefaults(undefined);
  private readings: Reading[] = [];
  private events: PhantomEvent[] = [];
  lastTickAt: number | null = null;

  constructor(
    private readonly store: JsonStore,
    readonly link: NightscoutLink,
    private readonly sim: Simulation,
    private readonly timeZone: string,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<void> {
    this.settings = withDefaults(await this.store.read<Partial<Settings>>('settings'));
    this.readings = (await this.store.read<Reading[]>('readings')) ?? [];
    this.events = (await this.store.read<PhantomEvent[]>('events')) ?? [];
    await this.link.load();
    this.sim.reset(this.settings.simulation.seed, this.now());
  }

  get modelReady(): boolean {
    return this.sim.ready;
  }

  /** One scheduler tick: advance the patient, send its reading, read the loop back. */
  async tick(at: number = this.now()): Promise<void> {
    this.lastTickAt = at;
    const ns = this.settings.nightscout;

    if (this.settings.simulation.running) {
      const loop: LoopInputs = {
        treatments: this.link.getTreatments(),
        profile: this.link.getProfile(),
      };
      const sgv = this.sim.step(at, loop);
      if (sgv !== undefined) {
        const reading = this.addReading(at, sgv);
        await this.store.write('readings', this.readings);
        if (ns.upload) await this.link.enqueue([this.toEntry(reading)]);
      }
    }

    if (ns.upload) await this.link.flush();
    if (ns.readBack) await this.link.pull();
  }

  private addReading(at: number, sgv: number): Reading {
    const value = Math.round(Math.min(400, Math.max(39, sgv)));
    const prev = this.readings.at(-1);
    const direction =
      prev === undefined || at - prev.date > 15 * 60_000
        ? 'NONE'
        : directionFor((value - prev.sgv) / ((at - prev.date) / 60_000));
    const reading: Reading = { date: at, sgv: value, direction };
    this.readings.push(reading);
    const oldest = at - READINGS_KEEP_MS;
    while ((this.readings[0]?.date ?? Infinity) < oldest) this.readings.shift();
    return reading;
  }

  private toEntry(r: Reading): SgvEntry {
    return {
      type: 'sgv',
      sgv: r.sgv,
      date: r.date,
      dateString: new Date(r.date).toISOString(),
      direction: r.direction,
      device: this.settings.nightscout.deviceName,
      app: 'Phantom',
      utcOffset: utcOffsetMinutes(this.timeZone, r.date),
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

    event.applied = this.sim.apply(event);
    this.events.push(event);
    if (this.events.length > EVENTS_KEEP) this.events.splice(0, this.events.length - EVENTS_KEEP);
    await this.store.write('events', this.events);
    return event;
  }

  /** The Nightscout treatment for an announced event. */
  private announcement(e: PhantomEvent): Record<string, unknown> {
    const base = {
      date: e.at,
      created_at: new Date(e.at).toISOString(),
      utcOffset: utcOffsetMinutes(this.timeZone, e.at),
      app: 'Phantom',
      enteredBy: 'Phantom',
      notes: `Phantom ${e.label} (${e.id})`,
    };
    if (e.kind === 'carbs-announced') {
      return { ...base, eventType: 'Carb Correction', carbs: e.params['grams'] };
    }
    return { ...base, eventType: 'Note' };
  }

  async updateSettings(patch: unknown): Promise<Settings> {
    const next = applySettingsPatch(this.settings, patch);
    const reseed = next.simulation.seed !== this.settings.simulation.seed;
    this.settings = next;
    await this.store.write('settings', this.settings);
    if (reseed) this.sim.reset(this.settings.simulation.seed, this.now());
    return this.settings;
  }

  /** Starts the patient over from the seed, forgetting readings and events. */
  async reset(): Promise<void> {
    this.sim.reset(this.settings.simulation.seed, this.now());
    this.readings = [];
    this.events = [];
    await this.store.write('readings', this.readings);
    await this.store.write('events', this.events);
  }

  getReadings(since = 0): Reading[] {
    return this.readings.filter((r) => r.date >= since);
  }

  getEvents(since = 0): PhantomEvent[] {
    return this.events.filter((e) => e.at >= since);
  }
}
