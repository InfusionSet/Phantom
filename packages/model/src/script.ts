/**
 * A scripted run from a plain JSON description: a patient, a variability level and seed, a
 * sensor, and a timed list of what happens. Used by the command line (`phantom-sim`) and, later,
 * by the server's scenarios. Pure: no files, no clock.
 */
import { fit, isPresetName, PRESETS, referenceAdult, type FitTarget } from './fit.js';
import { makePatient, type Patient } from './patient.js';
import { Sensor, SensorFaults, isSensorFaultKind, type SensorSettings } from './sensor.js';
import { Sim, isMealType, type MealType } from './sim.js';
import {
  HAND_KINDS,
  Variability,
  isDisturbanceKind,
  isLevel,
  isPatternClass,
  type HandKind,
  type LogEntry,
  type VariabilityOptions,
} from './variability.js';

export type ScriptEvent =
  | { t: number; kind: 'bolus'; units: number }
  | { t: number; kind: 'carbs'; grams: number; type?: MealType }
  | { t: number; kind: 'basal'; rate: number }
  | {
      t: number;
      kind: 'disturbance';
      type: string;
      minutes?: number;
      severity?: number;
      grams?: number;
      intensity?: 'moderate' | 'hard';
    }
  | { t: number; kind: 'event'; type: HandKind; factor: number; minutes?: number; ramp?: number }
  | { t: number; kind: 'sensor'; type: string; minutes: number; magnitude?: number };

export interface Script {
  /** A preset name, the clinical values to fit, or 'reference' (the pinned reference adult). */
  patient: string | FitTarget | { params: Partial<Patient>; basal: number };
  minutes: number;
  /** Starting plasma glucose, mg/dL; default the steady glucose of the basal. */
  g0?: number;
  variability?: VariabilityOptions & { seed?: number };
  /** Sensor settings and seed; false for no sensor column. */
  sensor?: false | (Partial<SensorSettings> & { seed?: number });
  events?: ScriptEvent[];
}

export interface ScriptRow {
  minute: number;
  plasma: number;
  interstitial: number;
  /** A reading every 5 minutes; null between readings and in a gap. */
  sensor: number | null;
  basal: number;
  mS: number;
  mE: number;
  fEx: number;
  absorb: number;
  tmaxMult: number;
}

export interface ScriptResult {
  patient: Patient;
  basal: number;
  rows: ScriptRow[];
  log: LogEntry[];
}

export class ScriptError extends Error {}

function num(v: unknown, what: string, min = -Infinity, max = Infinity): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new ScriptError(`${what} must be a number from ${min} to ${max}`);
  }
  return v;
}

/** Check a script read from JSON; throws ScriptError with a plain message. */
export function parseScript(raw: unknown): Script {
  if (typeof raw !== 'object' || raw === null) throw new ScriptError('a script is a JSON object');
  const o = raw as Record<string, unknown>;
  const minutes = num(o['minutes'], 'minutes', 1, 90 * 1440);
  const patient = o['patient'] ?? 'reference';
  if (typeof patient === 'string') {
    if (patient !== 'reference' && !isPresetName(patient)) {
      throw new ScriptError(`unknown patient "${patient}"`);
    }
  } else if (typeof patient !== 'object' || patient === null) {
    throw new ScriptError('patient is a preset name or an object');
  }
  const v = o['variability'] as Record<string, unknown> | undefined;
  if (v !== undefined) {
    if (v['level'] !== undefined && !(typeof v['level'] === 'string' && isLevel(v['level']))) {
      throw new ScriptError('variability.level is off, low, realistic or high');
    }
    const pat = v['pattern'];
    if (pat !== undefined && pat !== 'draw' && !(typeof pat === 'string' && isPatternClass(pat))) {
      throw new ScriptError('variability.pattern is a class such as llh, or draw');
    }
  }
  const events = (o['events'] ?? []) as unknown[];
  if (!Array.isArray(events)) throw new ScriptError('events is a list');
  for (const [i, e] of events.entries()) {
    const ev = e as Record<string, unknown>;
    num(ev['t'], `events[${i}].t`, 0, minutes);
    const kind = ev['kind'];
    const type = ev['type'];
    if (kind === 'carbs' && type !== undefined && !(typeof type === 'string' && isMealType(type))) {
      throw new ScriptError(`events[${i}].type is a meal type`);
    }
    if (kind === 'disturbance' && !(typeof type === 'string' && isDisturbanceKind(type))) {
      throw new ScriptError(`events[${i}].type is a disturbance kind`);
    }
    if (kind === 'event' && !(HAND_KINDS as readonly unknown[]).includes(type)) {
      throw new ScriptError(`events[${i}].type is one of ${HAND_KINDS.join(', ')}`);
    }
    if (kind === 'sensor' && !(typeof type === 'string' && isSensorFaultKind(type))) {
      throw new ScriptError(`events[${i}].type is a sensor fault`);
    }
    if (!['bolus', 'carbs', 'basal', 'disturbance', 'event', 'sensor'].includes(String(kind))) {
      throw new ScriptError(`events[${i}].kind is not known`);
    }
  }
  return raw as Script;
}

function resolvePatient(spec: Script['patient']): { patient: Patient; basal: number } {
  if (spec === 'reference') return { patient: referenceAdult(), basal: 0.8 };
  if (typeof spec === 'string') {
    if (!isPresetName(spec)) throw new ScriptError(`unknown patient "${spec}"`);
    const target = PRESETS[spec];
    return { patient: fit(target), basal: target.basal };
  }
  if ('params' in spec) return { patient: makePatient(spec.params), basal: spec.basal };
  return { patient: fit(spec), basal: spec.basal };
}

/** Run a script minute by minute. Minute 0 is midnight. */
export function runScript(script: Script): ScriptResult {
  const { patient, basal } = resolvePatient(script.patient);
  const sim = new Sim(patient, basal, { g0: script.g0 });
  const { seed = 1, ...vopts } = script.variability ?? { level: 'off' as const };
  const variability = new Variability(seed, vopts);
  const sensor =
    script.sensor === false
      ? null
      : new Sensor(script.sensor?.seed ?? seed, { ...(script.sensor ?? {}) });
  const faults = new SensorFaults(seed, { chaos: variability.chaos });
  const events = [...(script.events ?? [])].sort((a, b) => a.t - b.t);
  const rows: ScriptRow[] = [];
  let next = 0;
  for (let m = 0; m < script.minutes; m++) {
    while (next < events.length && (events[next]?.t ?? Infinity) <= sim.t) {
      const ev = events[next] as ScriptEvent;
      next += 1;
      switch (ev.kind) {
        case 'bolus':
          sim.bolus(ev.units * variability.bolusFactor());
          break;
        case 'carbs':
          sim.meal(ev.grams, ev.type ?? 'mixed', ...variability.mealFactors());
          break;
        case 'basal':
          sim.basal = ev.rate;
          break;
        case 'disturbance':
          if (isDisturbanceKind(ev.type)) {
            variability.start(ev.type, sim, {
              minutes: ev.minutes,
              sev: ev.severity,
              grams: ev.grams,
              intensity: ev.intensity,
            });
          }
          break;
        case 'event':
          variability.startHand(ev.type, sim, {
            factor: ev.factor,
            ...(ev.minutes !== undefined ? { minutes: ev.minutes } : {}),
            ...(ev.ramp !== undefined ? { ramp: ev.ramp } : {}),
          });
          break;
        case 'sensor':
          if (isSensorFaultKind(ev.type)) {
            faults.start(ev.type, sim.t, {
              minutes: ev.minutes,
              ...(ev.magnitude !== undefined ? { magnitude: ev.magnitude } : {}),
            });
          }
          break;
      }
    }
    variability.tick(sim);
    faults.tick(sim.t);
    sim.step();
    let reading: number | null = null;
    if (sensor && sim.t % 5 === 0) reading = faults.apply(sim.t, sensor.raw(sim.c));
    rows.push({
      minute: sim.t,
      plasma: sim.g,
      interstitial: sim.c,
      sensor: reading,
      basal: sim.basal,
      mS: sim.mS,
      mE: sim.mE,
      fEx: sim.fEx,
      absorb: sim.absorb,
      tmaxMult: sim.tmaxMult,
    });
  }
  return { patient, basal, rows, log: variability.log };
}

/** A run as CSV, one line a minute. */
export function scriptCsv(result: ScriptResult): string {
  const head =
    'minute,plasma_mgdl,interstitial_mgdl,sensor_mgdl,basal_uh,sensitivity,liver,extra_uptake,absorbed,site';
  const f = (x: number, d: number): string => x.toFixed(d);
  const lines = result.rows.map((r) =>
    [
      r.minute,
      f(r.plasma, 2),
      f(r.interstitial, 2),
      r.sensor ?? '',
      f(r.basal, 3),
      f(r.mS, 4),
      f(r.mE, 4),
      f(r.fEx, 5),
      f(r.absorb, 4),
      f(r.tmaxMult, 4),
    ].join(','),
  );
  return [head, ...lines].join('\n') + '\n';
}
