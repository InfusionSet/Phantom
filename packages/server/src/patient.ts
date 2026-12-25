/**
 * The patient behind the engine: the model package driven by wall-clock time, with insulin from
 * the loop's records, a ledger of what was done by hand, and checkpoints so a late or changed
 * record replays the recent past (app plan §4).
 *
 * Simulated minute 0 is local midnight of the day the patient was started, so the model's time
 * of day is the container's. Every 5 simulated minutes the sensor gives a reading and a
 * checkpoint is kept, for the last 6 hours. A checkpoint holds every random stream, so a replay
 * draws the same numbers and the body's own wandering is not rolled again.
 */
import {
  INSULINS,
  insulinParameters,
  PRESETS,
  Sensor,
  SensorFaults,
  Sim,
  Variability,
  fit,
  fitFlags,
  isDisturbanceKind,
  isMealType,
  isSensorFaultKind,
  type FitTarget,
  type LogEntry,
  type Patient,
  type SensorFault,
  type SensorFaultsSnapshot,
  type SensorSnapshot,
  type SimSnapshot,
  type VariabilityOptions,
  type VariabilitySnapshot,
} from '@phantom/model';
import type { ApplyResult, BodyEvent, LoopInputs, PhantomEvent, Simulation } from './engine.js';
import { planFromRecords, type InsulinPlan } from './insulin.js';
import type { Settings } from './settings.js';
import { minuteOfDay } from './time.js';

const MIN = 60_000;
const WINDOW = 6 * 60; // minutes of checkpoints kept
const LOG_KEEP = 7 * 1440; // minutes of the body's log kept
const MAX_GAP = 7 * 1440; // a longer stop starts the patient over
const STATE_VERSION = 1;

type Command =
  | { type: 'action'; kind: string; params: Record<string, number | string> }
  | { type: 'cancel'; id: string }
  | {
      type: 'configure';
      options: VariabilityOptions;
      sensorSd: number;
      deterministic: boolean;
      insulinSource: 'loop' | 'manual';
      manualRate: number;
    }
  | { type: 'walk'; which: 'hour' | 'day'; offset: number };

interface LedgerEntry {
  minute: number;
  cmd: Command;
  applied: boolean;
  /** The model's id for what the command started, once applied. */
  modelId?: string;
}

interface Used {
  basal: number;
  bolus: number;
  loop: boolean;
}

interface Checkpoint {
  minute: number;
  sim: SimSnapshot;
  variability: VariabilitySnapshot;
  sensor: SensorSnapshot;
  faults: SensorFaultsSnapshot;
  source: 'loop' | 'manual';
  manualRate: number;
}

export interface PatientReading {
  minute: number;
  at: number;
  sgv: number | null;
  plasma: number;
}

interface SavedState {
  version: number;
  key: string;
  epoch: number;
  patient: Patient;
  basal: number;
  target: FitTarget;
  flags: string[];
  current: Checkpoint;
  log: LogEntry[];
  faultLog: SensorFault[];
  ledger: LedgerEntry[];
  readings: PatientReading[];
  reported: string[];
}

/** The settings that make a different patient: a change starts the patient over. */
function patientKey(s: Settings): string {
  const m = s.model;
  const target = m.preset === 'custom' ? [m.weight, m.basal, m.isf, m.cr] : [m.preset];
  // Dose effects are named only when on, so a patient saved before they existed keeps its key.
  return JSON.stringify([
    ...target,
    m.insulin,
    s.simulation.seed,
    ...(m.doseEffects ? ['dose-effects'] : []),
  ]);
}

function targetOf(s: Settings): FitTarget {
  const m = s.model;
  return m.preset === 'custom'
    ? { weight: m.weight, basal: m.basal, isf: m.isf, cr: m.cr }
    : { ...PRESETS[m.preset] };
}

export function variabilityOptions(s: Settings): VariabilityOptions {
  const m = s.model;
  if (m.deterministic) return { level: 'off' };
  return {
    level: m.level,
    ...(m.drift !== null ? { drift: m.drift } : {}),
    ...(m.chaos !== null ? { chaos: m.chaos } : {}),
    pattern: m.pattern,
    sources: { ...m.sources },
  };
}

function makeSensor(seed: number, sd: number, deterministic: boolean): Sensor {
  return deterministic
    ? new Sensor(seed, { sd: 0, gainSd: 0, offsetSd: 0 })
    : new Sensor(seed, { sd });
}

const fitCache = new Map<string, { patient: Patient; flags: string[] }>();

function fitted(target: FitTarget, insulin: keyof typeof INSULINS, doseEffects: boolean) {
  const key = JSON.stringify([target, insulin, doseEffects]);
  let hit = fitCache.get(key);
  if (hit === undefined) {
    const patient = fit(target, { over: insulinParameters(insulin, doseEffects) });
    hit = { patient, flags: fitFlags(patient) };
    fitCache.set(key, hit);
  }
  return hit;
}

export class PatientSimulation implements Simulation {
  readonly ready = true;
  private key = '';
  private seed = 1;
  /** ms of simulated minute 0 */
  private epoch = 0;
  private patient!: Patient;
  private basal = 0.8;
  private target!: FitTarget;
  private flags: string[] = [];
  private sim!: Sim;
  private variability!: Variability;
  private sensor!: Sensor;
  private faults!: SensorFaults;
  private source: 'loop' | 'manual' = 'loop';
  private manualRate = 0.8;
  private sensorSd = 7.9;
  private deterministic = false;
  private ledger: LedgerEntry[] = [];
  private used = new Map<number, Used>();
  private checkpoints: Checkpoint[] = [];
  private readings: PatientReading[] = [];
  private returnedMinute = -Infinity;
  private reported = new Set<string>();
  private planSource: InsulinPlan['source'] = 'patient';

  constructor(private readonly timeZone: string) {}

  // ------------------------------------------------------------------ set-up

  reset(settings: Settings, now: number): void {
    const m = settings.model;
    this.key = patientKey(settings);
    this.seed = settings.simulation.seed;
    this.target = targetOf(settings);
    const f = fitted(this.target, m.insulin, m.doseEffects);
    this.patient = f.patient;
    this.flags = f.flags;
    this.basal = this.target.basal;
    const nowMin = Math.floor(now / MIN) * MIN;
    const tod = minuteOfDay(this.timeZone, nowMin);
    this.epoch = nowMin - tod * MIN;
    this.sim = new Sim(this.patient, this.basal);
    this.sim.t = tod;
    this.variability = new Variability(this.seed, variabilityOptions(settings));
    this.sensorSd = m.sensorSd;
    this.deterministic = m.deterministic;
    this.sensor = makeSensor(this.seed, m.sensorSd, m.deterministic);
    this.faults = new SensorFaults(this.seed, { chaos: this.variability.chaos });
    this.source = m.insulinSource;
    this.manualRate = m.manualBasal ?? this.basal;
    this.ledger = [];
    this.used.clear();
    this.readings = [];
    this.returnedMinute = -Infinity;
    this.reported.clear();
    this.checkpoints = [this.checkpoint()];
  }

  /** Settings changed: start over for a new patient or seed, else change the body from now. */
  configure(settings: Settings, now: number, loop: LoopInputs): void {
    if (patientKey(settings) !== this.key) {
      this.reset(settings, now);
      return;
    }
    const m = settings.model;
    this.command(now, loop, {
      type: 'configure',
      options: variabilityOptions(settings),
      sensorSd: m.sensorSd,
      deterministic: m.deterministic,
      insulinSource: m.insulinSource,
      manualRate: m.manualBasal ?? this.basal,
    });
  }

  // ------------------------------------------------------------------ commands

  apply(event: PhantomEvent, now: number, loop: LoopInputs): ApplyResult {
    const entry = this.command(now, loop, {
      type: 'action',
      kind: event.kind,
      params: event.params,
    });
    return { applied: true, ...(entry.modelId !== undefined ? { modelId: entry.modelId } : {}) };
  }

  /** End a disturbance or sensor fault early. */
  cancel(id: string, now: number, loop: LoopInputs): boolean {
    this.advance(now, loop);
    // One that has already ended may still be fading out: there is nothing left to cancel.
    const t = this.sim.t;
    const known =
      this.variability.active.some((a) => a.id === id && a.end > t) ||
      this.faults.active.some((f) => f.id === id && f.end > t);
    if (!known) return false;
    this.command(now, loop, { type: 'cancel', id });
    return true;
  }

  setWalk(which: 'hour' | 'day', offset: number, now: number, loop: LoopInputs): void {
    this.command(now, loop, { type: 'walk', which, offset });
  }

  /** Bring the patient up to now, then do `cmd` at this minute and keep it in the ledger. */
  private command(now: number, loop: LoopInputs, cmd: Command): LedgerEntry {
    this.advance(now, loop);
    const entry: LedgerEntry = { minute: this.sim.t, cmd, applied: false };
    this.ledger.push(entry);
    this.exec(entry);
    return entry;
  }

  private exec(entry: LedgerEntry): void {
    entry.applied = true;
    const cmd = entry.cmd;
    const sim = this.sim;
    const v = this.variability;
    switch (cmd.type) {
      case 'configure':
        v.configure(cmd.options, true);
        this.faults.configure({ chaos: v.chaos });
        if (cmd.sensorSd !== this.sensorSd || cmd.deterministic !== this.deterministic) {
          this.sensor = makeSensor(this.seed, cmd.sensorSd, cmd.deterministic);
          this.sensorSd = cmd.sensorSd;
          this.deterministic = cmd.deterministic;
        }
        this.source = cmd.insulinSource;
        this.manualRate = cmd.manualRate;
        return;
      case 'walk':
        v.setWalk(cmd.which, cmd.offset);
        return;
      case 'cancel':
        if (!v.cancel(cmd.id, sim.t)) this.faults.cancel(cmd.id, sim.t);
        return;
      case 'action':
        break;
    }
    const p = cmd.params;
    const n = (k: string): number | undefined => (typeof p[k] === 'number' ? p[k] : undefined);
    const req = (k: string): number => n(k) ?? 0;
    const kind = cmd.kind;
    switch (kind) {
      case 'carbs':
      case 'meal': {
        const type = typeof p['type'] === 'string' && isMealType(p['type']) ? p['type'] : 'mixed';
        sim.meal(req('grams'), type, ...v.mealFactors());
        return;
      }
      case 'injection':
        sim.bolus(req('units') * v.bolusFactor());
        return;
      case 'sensitivity':
      case 'egp':
      case 'digestion':
        entry.modelId = v.startHand(kind, sim, {
          factor: req('factor'),
          minutes: req('minutes'),
          ramp: n('ramp') ?? 0,
        }).id;
        return;
      case 'cycle':
        entry.modelId = v.startHand('cycle', sim, {
          factor: req('factor'),
          minutes: req('days') * 1440,
        }).id;
        return;
      case 'dawn':
        entry.modelId = v.startHand('dawn', sim, { factor: req('depth') }).id;
        return;
      case 'site_change':
        entry.modelId = v.startHand('site_change', sim, { factor: req('multiplier') }).id;
        return;
      case 'site_failure':
        entry.modelId = v.startHand('site_failure', sim, {
          factor: req('fraction'),
          minutes: req('minutes'),
          ramp: n('ramp') ?? 0,
        }).id;
        return;
      case 'compression':
        entry.modelId = this.faults.start('compression', sim.t, {
          minutes: req('minutes'),
          magnitude: req('depth'),
        }).id;
        return;
      case 'dropout':
        entry.modelId = this.faults.start('dropout', sim.t, { minutes: req('minutes') }).id;
        return;
      case 'sensor_fault': {
        const fault = typeof p['fault'] === 'string' ? p['fault'] : '';
        if (isSensorFaultKind(fault)) {
          // A jump is in mg/dL, a drift in per cent (the model takes a fraction), stuck has none.
          const magnitude =
            fault === 'jump' ? req('jump') : fault === 'drift' ? req('drift') / 100 : 0;
          entry.modelId = this.faults.start(fault, sim.t, {
            minutes: req('minutes'),
            magnitude,
          }).id;
        }
        return;
      }
    }
    if (isDisturbanceKind(kind)) {
      const hours = n('hours');
      const minutes = hours !== undefined ? Math.round(hours * 60) : n('minutes');
      const intensity = p['intensity'] === 'hard' ? 'hard' : undefined;
      entry.modelId = v.start(kind, sim, {
        minutes,
        sev: n('severity'),
        grams: n('grams'),
        intensity,
        source: 'hand',
      }).id;
    }
  }

  // ------------------------------------------------------------------ time

  private inputs(minute: number, plan: InsulinPlan): Used {
    if (this.source === 'manual') return { basal: this.manualRate, bolus: 0, loop: false };
    const at = this.epoch + minute * MIN;
    let bolus = 0;
    for (const b of plan.boluses(at, at + MIN)) bolus += b.units;
    return { basal: plan.basalAt(at + MIN / 2), bolus, loop: true };
  }

  private plan(loop: LoopInputs): InsulinPlan {
    const plan = planFromRecords(loop.treatments, loop.profile, this.basal, this.timeZone);
    this.planSource = plan.source;
    return plan;
  }

  private checkpoint(): Checkpoint {
    const variability = this.variability.snapshot();
    variability.log = [];
    return {
      minute: this.sim.t,
      sim: this.sim.snapshot(),
      variability,
      sensor: this.sensor.snapshot(),
      faults: this.faults.snapshot(),
      source: this.source,
      manualRate: this.manualRate,
    };
  }

  private restore(cp: Checkpoint): void {
    const log = this.variability.log.filter((e) => e.t < cp.minute);
    const faultLog = this.faults.log.filter((f) => f.start < cp.minute);
    this.sim = Sim.restore(cp.sim);
    this.variability = Variability.restore(cp.variability);
    this.variability.log = log;
    this.sensor = Sensor.restore(cp.sensor);
    this.sensorSd = cp.sensor.settings.sd;
    this.faults = SensorFaults.restore(cp.faults);
    this.faults.log.push(...faultLog);
    this.source = cp.source;
    this.manualRate = cp.manualRate;
    for (const e of this.ledger) if (e.minute >= cp.minute) e.applied = false;
    this.readings = this.readings.filter((r) => r.minute <= cp.minute);
    this.checkpoints = this.checkpoints.filter((c) => c.minute <= cp.minute);
  }

  /** If the loop's records now say something else about a minute already simulated, go back. */
  private replayIfChanged(plan: InsulinPlan): void {
    const oldest = this.checkpoints[0];
    if (oldest === undefined) return;
    for (let m = oldest.minute; m < this.sim.t; m++) {
      const u = this.used.get(m);
      if (u === undefined || !u.loop) continue;
      const wanted = this.inputs(m, plan);
      if (Math.abs(wanted.basal - u.basal) > 1e-9 || Math.abs(wanted.bolus - u.bolus) > 1e-9) {
        const cp = [...this.checkpoints].reverse().find((c) => c.minute <= m) ?? oldest;
        this.restore(cp);
        return;
      }
    }
  }

  private advance(now: number, loop: LoopInputs): void {
    const target = Math.floor((now - this.epoch) / MIN);
    if (target - this.sim.t > MAX_GAP) {
      // stopped for over a week: the old run means nothing now
      this.resetFromCurrent(now);
      return;
    }
    if (target <= this.sim.t) return;
    const plan = this.plan(loop);
    if (this.source === 'loop') this.replayIfChanged(plan);
    while (this.sim.t < target) this.minute(plan);
    this.prune();
  }

  private resetFromCurrent(now: number): void {
    const nowMin = Math.floor(now / MIN) * MIN;
    const tod = minuteOfDay(this.timeZone, nowMin);
    this.epoch = nowMin - tod * MIN;
    this.sim = new Sim(this.patient, this.basal);
    this.sim.t = tod;
    this.ledger = [];
    this.used.clear();
    this.readings = [];
    this.checkpoints = [this.checkpoint()];
  }

  private minute(plan: InsulinPlan): void {
    const m = this.sim.t;
    for (const e of this.ledger) if (e.minute === m && !e.applied) this.exec(e);
    const u = this.inputs(m, plan);
    this.sim.basal = u.basal;
    if (u.bolus > 0) this.sim.bolus(u.bolus * this.variability.bolusFactor());
    this.used.set(m, u);
    this.variability.tick(this.sim);
    this.faults.tick(m);
    this.sim.step();
    if (this.sim.t % 5 === 0) {
      const sgv = this.faults.apply(this.sim.t, this.sensor.raw(this.sim.c));
      this.readings.push({
        minute: this.sim.t,
        at: this.epoch + this.sim.t * MIN,
        sgv,
        plasma: this.sim.g,
      });
      this.checkpoints.push(this.checkpoint());
    }
  }

  private prune(): void {
    const from = this.sim.t - WINDOW;
    while ((this.checkpoints[1]?.minute ?? Infinity) <= from) this.checkpoints.shift();
    const oldest = this.checkpoints[0]?.minute ?? this.sim.t;
    this.ledger = this.ledger.filter((e) => e.minute >= oldest);
    for (const m of this.used.keys()) if (m < oldest) this.used.delete(m);
    this.readings = this.readings.filter((r) => r.minute >= this.sim.t - WINDOW);
    const logFrom = this.sim.t - LOG_KEEP;
    this.variability.log = this.variability.log.filter((e) => e.t >= logFrom);
    const fl = this.faults.log.filter((f) => f.start >= logFrom);
    this.faults.log.splice(0, this.faults.log.length, ...fl);
  }

  step(now: number, loop: LoopInputs): { sgv: number | null; plasma: number } | undefined {
    this.advance(now, loop);
    const r = this.readings.at(-1);
    if (r === undefined || r.minute <= this.returnedMinute) return undefined;
    this.returnedMinute = r.minute;
    return { sgv: r.sgv, plasma: r.plasma };
  }

  /** What the body did by itself since the last call. */
  bodyEvents(): BodyEvent[] {
    const out: BodyEvent[] = [];
    for (const e of this.variability.log) {
      if (e.source !== 'body' || this.reported.has(e.id)) continue;
      this.reported.add(e.id);
      out.push({
        id: e.id,
        kind: e.kind,
        at: this.epoch + e.t * MIN,
        params:
          e.kind === 'snack' || e.kind === 'missed_meal'
            ? { grams: round(e.amount, 1) }
            : { minutes: e.amount, severity: round(e.sev, 2) },
      });
    }
    for (const f of this.faults.log) {
      if (f.source !== 'body' || this.reported.has(f.id)) continue;
      this.reported.add(f.id);
      out.push({
        id: f.id,
        kind: f.kind,
        at: this.epoch + f.start * MIN,
        params:
          f.kind === 'compression'
            ? { minutes: f.end - f.start, depth: round(f.magnitude, 1) }
            : { minutes: f.end - f.start },
      });
    }
    return out;
  }

  // ------------------------------------------------------------------ views

  private time(minute: number): number {
    return this.epoch + minute * MIN;
  }

  /** The patient's state now: the truth behind the readings. */
  describe(): Record<string, unknown> {
    const sim = this.sim;
    const v = this.variability;
    return {
      at: this.time(sim.t),
      plasma: sim.g,
      interstitial: sim.c,
      sensor: this.readings.at(-1)?.sgv ?? null,
      insulin: {
        source: this.source,
        scheduleFrom: this.source === 'manual' ? 'manual' : this.planSource,
        basalNow: sim.basal,
        depotUnits: sim.depotInsulin,
        plasmaMuPerL: sim.plasmaInsulin,
      },
      carbs: { inGutGrams: sim.carbsInGut, absorbingGramsPerMinute: sim.carbAbsorption },
      modifiers: {
        sensitivity: sim.mS,
        liver: sim.mE,
        extraUptake: sim.fEx,
        absorbed: sim.absorb,
        site: sim.tmaxMult,
      },
      drift: {
        pattern: v.pattern,
        patternNow: v.now.pattern,
        dawnTonight: v.dawn,
        dawnNow: v.now.dawn,
        walkHour: v.uFast,
        walkDay: v.uSlow,
      },
      deterministic: this.deterministic,
    };
  }

  /** What is in force and what happened lately. */
  disturbances(): Record<string, unknown> {
    const v = this.variability;
    const since = this.sim.t - 1440;
    return {
      active: [
        ...v.active.map((a) => ({
          id: a.id,
          kind: a.kind,
          source: a.source,
          start: this.time(a.start),
          end: this.time(a.end),
          severity: a.sev,
          ...(a.factor !== undefined ? { factor: a.factor } : {}),
        })),
        ...this.faults.active.map((f) => ({
          id: f.id,
          kind: f.kind,
          source: f.source,
          start: this.time(f.start),
          end: this.time(f.end),
          magnitude: f.magnitude,
        })),
      ],
      recent: v.log
        .filter((e) => e.t >= since)
        .map((e) => ({
          id: e.id,
          kind: e.kind,
          source: e.source,
          at: this.time(e.t),
          amount: e.amount,
          severity: e.sev,
        })),
    };
  }

  variabilityView(): Record<string, unknown> {
    const v = this.variability;
    const next = v.nextSiteChange(this.sim.t);
    return {
      seed: this.seed,
      drift: v.drift,
      chaos: v.chaos,
      settings: v.settings,
      pattern: v.pattern,
      /** The pattern's sensitivity factor each hour of the day. */
      patternCurve: v.curve === null ? null : v.curve.filter((_, i) => i % 60 === 0),
      dawnTonight: v.dawn,
      walks: { hour: v.uFast, day: v.uSlow },
      sensitivityNow: this.sim.mS,
      site: v.site,
      nextSiteChange: next === null ? null : this.time(next),
      kinds: v.table,
    };
  }

  patientView(): Record<string, unknown> {
    return {
      target: this.target,
      parameters: this.patient,
      flags: this.flags,
      startedAt: this.epoch,
    };
  }

  // ------------------------------------------------------------------ storage

  save(): SavedState {
    return {
      version: STATE_VERSION,
      key: this.key,
      epoch: this.epoch,
      patient: this.patient,
      basal: this.basal,
      target: this.target,
      flags: this.flags,
      current: this.checkpoint(),
      log: this.variability.log,
      faultLog: [...this.faults.log],
      ledger: this.ledger.filter((e) => e.minute >= this.sim.t),
      readings: this.readings,
      reported: [...this.reported],
    };
  }

  /** Carry on from a saved state if it is for the same patient; false to start over. */
  load(saved: unknown, settings: Settings): boolean {
    const s = saved as SavedState | undefined;
    if (s?.version !== STATE_VERSION || s.key !== patientKey(settings)) return false;
    this.key = s.key;
    this.seed = settings.simulation.seed;
    this.epoch = s.epoch;
    this.patient = s.patient;
    this.basal = s.basal;
    this.target = s.target;
    this.flags = s.flags;
    this.ledger = [];
    this.used.clear();
    this.checkpoints = [];
    this.readings = s.readings;
    this.returnedMinute = s.readings.at(-1)?.minute ?? -Infinity;
    this.reported = new Set(s.reported);
    this.sim = Sim.restore(s.current.sim);
    this.variability = Variability.restore(s.current.variability);
    this.variability.log = s.log;
    this.sensor = Sensor.restore(s.current.sensor);
    this.sensorSd = s.current.sensor.settings.sd;
    this.deterministic = settings.model.deterministic;
    this.faults = SensorFaults.restore(s.current.faults);
    this.faults.log.push(...s.faultLog);
    this.source = s.current.source;
    this.manualRate = s.current.manualRate;
    this.checkpoints = [this.checkpoint()];
    return true;
  }
}

function round(x: number, d: number): number {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}
