/**
 * The clinical tests and the fit (model spec §4.3): from a person's weight, basal, ISF and
 * carb ratio to the model's parameters. `ks` comes from the basal, `egp0` from the carb ratio
 * and `vg` from the ISF, repeated until they settle.
 */
import { clearance, makePatient, steadyState, type Patient } from './patient.js';
import { Sim } from './sim.js';
import { G_REF, MGDL_PER_MMOLL } from './units.js';

/** The `ks` for which the basal holds `gRef` mg/dL. */
export function fitKs(p: Patient, basal: number, gRef = G_REF): Patient {
  const iSs = (basal * 1000) / 60.0 / clearance(p);
  let lo = 1e-3;
  let hi = 50.0;
  for (let n = 0; n < 60; n++) {
    const mid = Math.sqrt(lo * hi);
    const g = steadyState({ ...p, ks: mid }, iSs);
    if (g === null || g * MGDL_PER_MMOLL < gRef) hi = mid;
    else lo = mid;
  }
  return { ...p, ks: Math.sqrt(lo * hi) };
}

/** ISF: 80 / the bolus that takes glucose from 80 mg/dL above `gRef` down to `gRef` at 5 h, basal running. */
export function correctionTest(p: Patient, basal: number, gRef = G_REF, minute = 300): number {
  const start = gRef + 80.0;
  const target = gRef;
  const end = (dose: number): number => {
    const sim = new Sim(p, basal, { g0: start });
    sim.bolus(dose);
    for (let m = 0; m < minute; m++) sim.step();
    return sim.g;
  };
  let lo = 0.0;
  let hi = 80.0;
  for (let n = 0; n < 30; n++) {
    const mid = (lo + hi) / 2;
    if (end(mid) > target) lo = mid;
    else hi = mid;
  }
  return (start - target) / ((lo + hi) / 2);
}

/** CR: the grams per unit for which a bolus given with a 40 g mixed meal returns glucose to its start at 5 h. */
export function mealTest(p: Patient, basal: number, grams = 40.0, minute = 300): number {
  const end = (cr: number): number => {
    const sim = new Sim(p, basal);
    const g0 = sim.g;
    sim.meal(grams, 'mixed');
    sim.bolus(grams / cr);
    for (let m = 0; m < minute; m++) sim.step();
    return sim.g - g0;
  };
  let lo = 0.5;
  let hi = 200.0;
  for (let n = 0; n < 30; n++) {
    const mid = Math.sqrt(lo * hi);
    if (end(mid) > 0) hi = mid;
    else lo = mid;
  }
  return Math.sqrt(lo * hi);
}

export const EGP0_RANGE = [0.01, 0.026] as const;
export const VG_RANGE = [0.12, 0.26] as const;

export interface FitTarget {
  weight: number;
  basal: number;
  isf: number;
  cr: number;
}

/** Fit a patient to its clinical values. `gRef` is the glucose the true basal holds. */
export function fit(
  target: FitTarget,
  opts: { rounds?: number; gRef?: number; over?: Partial<Patient> } = {},
): Patient {
  const { weight, basal, isf, cr } = target;
  const rounds = opts.rounds ?? 3;
  const gRef = opts.gRef ?? G_REF;
  let p = fitKs(makePatient({ ...opts.over, weight }), basal, gRef);
  for (let r = 0; r < rounds; r++) {
    let lo: number = EGP0_RANGE[0];
    let hi: number = EGP0_RANGE[1];
    for (let n = 0; n < 20; n++) {
      const mid = (lo + hi) / 2;
      if (mealTest(fitKs({ ...p, egp0: mid }, basal, gRef), basal) < cr) lo = mid;
      else hi = mid;
    }
    p = fitKs({ ...p, egp0: (lo + hi) / 2 }, basal, gRef);
    lo = VG_RANGE[0];
    hi = VG_RANGE[1];
    for (let n = 0; n < 20; n++) {
      const mid = (lo + hi) / 2;
      if (correctionTest(fitKs({ ...p, vg: mid }, basal, gRef), basal, gRef) > isf) lo = mid;
      else hi = mid;
    }
    p = fitKs({ ...p, vg: (lo + hi) / 2 }, basal, gRef);
  }
  return p;
}

/** Whether a fitted parameter sits at the edge of its search range (the target may be implausible). */
export function fitFlags(p: Patient): string[] {
  const flags: string[] = [];
  if (!(EGP0_RANGE[0] + 1e-4 < p.egp0 && p.egp0 < EGP0_RANGE[1] - 1e-4)) {
    flags.push('liver output at the edge of its range: the carb ratio may be implausible');
  }
  if (!(VG_RANGE[0] + 1e-3 < p.vg && p.vg < VG_RANGE[1] - 1e-3)) {
    flags.push('glucose volume at the edge of its range: the ISF may be implausible');
  }
  return flags;
}

/** The reference adult of the validation runs, fitted once to (70 kg, 0.8 U/h, ISF 50, CR 10) and pinned. */
export const REF_EGP0 = 0.01485;
export const REF_VG = 0.1728;

export function referenceAdult(): Patient {
  return fitKs(makePatient({ weight: 70.0, egp0: REF_EGP0, vg: REF_VG }), 0.8);
}

/** Built-in patients (spec §4.4). */
export const PRESETS = {
  'adult-average': { weight: 70, basal: 0.8, isf: 50, cr: 10 },
  'adult-sensitive': { weight: 60, basal: 0.45, isf: 90, cr: 16 },
  'adult-resistant': { weight: 100, basal: 1.8, isf: 22, cr: 5 },
  'adult-high-dose': { weight: 110, basal: 3.0, isf: 12, cr: 3 },
  teen: { weight: 55, basal: 1.0, isf: 40, cr: 8 },
  child: { weight: 30, basal: 0.4, isf: 150, cr: 18 },
} as const satisfies Record<string, FitTarget>;

export type PresetName = keyof typeof PRESETS;

export function isPresetName(v: string): v is PresetName {
  return Object.hasOwn(PRESETS, v);
}
