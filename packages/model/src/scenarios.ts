/**
 * Scripted runs (model spec §9): a run with timed boluses, meals and basal changes, and a
 * person on a pump with no loop over days (§9.3). Used by the tests and the command line.
 */
import type { Patient } from './patient.js';
import { Sim, type Core, type MealType } from './sim.js';
import { Variability, type VariabilityOptions } from './variability.js';

export type RunEvent =
  | { t: number; kind: 'bolus'; units: number }
  | { t: number; kind: 'meal'; grams: number; mealType?: MealType };

export interface RunOptions {
  events?: readonly RunEvent[];
  g0?: number;
  basalChanges?: readonly (readonly [number, number])[];
  hook?: (sim: Sim) => void;
  core?: Core;
  isf?: number;
  cr?: number;
}

export interface RunPoint {
  t: number;
  g: number;
  c: number;
}

/** Minute-by-minute plasma (g) and interstitial (c) glucose, mg/dL, minutes 0 to `minutes`. */
export function run(p: Patient, basal: number, minutes: number, opts: RunOptions = {}): RunPoint[] {
  const sim = new Sim(p, basal, {
    g0: opts.g0,
    ...(opts.core ? { core: opts.core } : {}),
    ...(opts.isf !== undefined ? { isf: opts.isf } : {}),
    ...(opts.cr !== undefined ? { cr: opts.cr } : {}),
  });
  const out: RunPoint[] = [{ t: 0, g: sim.g, c: sim.c }];
  for (let m = 0; m < minutes; m++) {
    for (const ev of opts.events ?? []) {
      if (ev.t !== sim.t) continue;
      if (ev.kind === 'bolus') sim.bolus(ev.units);
      else sim.meal(ev.grams, ev.mealType ?? 'mixed');
    }
    for (const [tm, rate] of opts.basalChanges ?? []) if (tm === sim.t) sim.basal = rate;
    opts.hook?.(sim);
    sim.step();
    out.push({ t: sim.t, g: sim.g, c: sim.c });
  }
  return out;
}

export interface OpenLoopOptions extends VariabilityOptions {
  seed: number | bigint;
  days: number;
  /** Three meals a day with boluses and corrections; without them, basal only. */
  meals?: boolean;
  /** A human carb-counting error on each meal bolus: counted = eaten · exp(N(−0.083, 0.25²)). */
  counting?: boolean;
}

/**
 * §9.3: a person on a pump with the right settings and no loop. Returns the plasma and
 * interstitial glucose of every minute (mg/dL) and the variability layer, for its log.
 */
export function openLoopDays(
  p: Patient,
  basal: number,
  isf: number,
  cr: number,
  opts: OpenLoopOptions,
): { g: number[]; c: number[]; variability: Variability } {
  const { seed, days, meals = true, counting = false, ...vopts } = opts;
  const sim = new Sim(p, basal);
  const v = new Variability(seed, vopts);
  const count = v.countingStream;
  const g: number[] = [];
  const c: number[] = [];
  let lastBolus = -999;
  let lastTreat = -999;
  const mealAt = new Map([
    [450, 45.0],
    [750, 60.0],
    [1110, 70.0],
  ]);
  for (let m = 0; m < days * 1440; m++) {
    const grams = mealAt.get(sim.t % 1440);
    if (meals && grams !== undefined) {
      sim.meal(grams, 'mixed', ...v.mealFactors());
      const counted = counting ? grams * Math.exp(-0.083 + 0.25 * count.normal()) : grams;
      const dose = counted / cr + Math.max(0.0, (sim.g - 110.0) / isf);
      sim.bolus(dose * v.bolusFactor());
      lastBolus = sim.t;
    } else if (meals && sim.g > 220.0 && sim.t - lastBolus >= 180) {
      // a correction, at most every 3 h
      sim.bolus(((sim.g - 120.0) / isf) * v.bolusFactor());
      lastBolus = sim.t;
    }
    if (sim.g < 65.0 && sim.t - lastTreat >= 20) {
      // treat a low with 15 g
      sim.meal(15.0, 'glucose', ...v.mealFactors());
      lastTreat = sim.t;
    }
    v.tick(sim);
    sim.step();
    g.push(sim.g);
    c.push(sim.c);
  }
  return { g, c, variability: v };
}
