/**
 * The patient's parameters (model spec §4) and the steady state they imply.
 */
import type { CurveName } from './curves.js';

export type InsulinModel = 'compartment' | CurveName;

export interface Patient {
  /** kg */
  weight: number;
  /** mmol/kg/min: liver output at zero insulin */
  egp0: number;
  /** mmol/kg/min: insulin-independent uptake */
  f01: number;
  /** 1/min */
  k12: number;
  /** L/kg: glucose distribution volume */
  vg: number;
  /** L/mU/min: transport sensitivity */
  sit: number;
  /** L/mU/min: disposal sensitivity */
  sid: number;
  /** L/mU: liver-output sensitivity */
  sie: number;
  ka1: number;
  ka2: number;
  ka3: number;
  /** mmol/L */
  renalThreshold: number;
  /** 1/min */
  renalRate: number;
  /** min: absorption time of the two-depot insulin chain */
  tmaxI: number;
  /** 1/min: insulin elimination */
  ke: number;
  /** L/kg: insulin distribution volume */
  vi: number;
  /** carbohydrate bioavailability */
  ag: number;
  /** the fitted scale on sit, sid and sie */
  ks: number;
  /** min: plasma to interstitial delay */
  tauIsf: number;
  /** counter-regulation strength ρ (0 = none, §7.4) */
  crGain: number;
  /** mmol/L */
  crThreshold: number;
  /** min */
  crTau: number;
  /** 'compartment', or (mirror core only) one of the loop curves */
  insulin: InsulinModel;
  /**
   * mmol/kg/min: the most glucose the gut passes to the blood (spec §6.4). 0 or absent: no
   * ceiling, the published 2004 gut.
   */
  ugCeil?: number;
  /**
   * How much longer absorption takes from a very large depot, as a fraction (spec §5.5): 1.5 is
   * up to 2.5 times as long. 0 or absent: absorption does not depend on how much insulin is
   * under the skin.
   */
  depotSlow?: number;
  /** U: the depot size at which half of that slowing is reached (only with `depotSlow`). */
  depotHalf?: number;
  /**
   * Share of delivered insulin that goes straight to the second depot (spec §5.6): the early
   * rise of the ultra-rapid insulins. 0 or absent: all of it passes both depots.
   */
  fastFraction?: number;
}

export const DEFAULT_PATIENT: Readonly<Patient> = Object.freeze({
  weight: 70.0,
  egp0: 0.0161,
  f01: 0.0097,
  k12: 0.066,
  vg: 0.16,
  sit: 51.2e-4,
  sid: 8.2e-4,
  sie: 520e-4,
  ka1: 0.006,
  ka2: 0.06,
  ka3: 0.03,
  renalThreshold: 9.0,
  renalRate: 0.003,
  tmaxI: 55.0,
  ke: 0.138,
  vi: 0.12,
  ag: 0.8,
  ks: 1.0,
  tauIsf: 8.0,
  crGain: 0.0,
  crThreshold: 3.9,
  crTau: 20.0,
  insulin: 'compartment',
  ugCeil: 0.0,
  depotSlow: 0.0,
  depotHalf: 40.0,
  fastFraction: 0.0,
});

export function makePatient(over: Partial<Patient> = {}): Patient {
  return { ...DEFAULT_PATIENT, ...over };
}

/** Insulin clearance, L/min. */
export function clearance(p: Patient): number {
  return p.ke * p.vi * p.weight;
}

/** The patient's insulin types, as the absorption time tmaxI in minutes (§5.1). */
export const INSULINS = {
  rapid: 55.0,
  'faster-aspart': 48.0,
  'ultra-rapid-lispro': 42.0,
} as const;

export type InsulinType = keyof typeof INSULINS;

/**
 * Insulin types whose absorption depends on the dose (spec §5.5, §5.6): parameters to give a
 * patient before the fit, in place of the tmaxI of `INSULINS`. Opt-in: nothing uses them unless
 * a caller asks, so a patient made the plain way absorbs every dose at the same speed.
 */
export const DOSE_DEPENDENT_INSULINS = {
  rapid: { tmaxI: 45.0, depotSlow: 1.5, depotHalf: 60.0, fastFraction: 0.0 },
  'faster-aspart': { tmaxI: 45.0, depotSlow: 1.5, depotHalf: 60.0, fastFraction: 0.12 },
  'ultra-rapid-lispro': { tmaxI: 45.0, depotSlow: 1.5, depotHalf: 60.0, fastFraction: 0.2 },
} as const satisfies Record<InsulinType, Partial<Patient>>;

/** The ceiling on gut flux to use when one is wanted, mmol/kg/min (spec §6.4). */
export const UG_CEIL = 0.035;

/**
 * The parameters an insulin type gives a patient before the fit. Plain: its tmaxI alone, the
 * published model. With `doseEffects`: absorption that slows with the depot, the fast route of
 * the faster insulins, and the ceiling on gut absorption (spec §5.5, §5.6, §6.4).
 */
export function insulinParameters(insulin: InsulinType, doseEffects = false): Partial<Patient> {
  return doseEffects
    ? { ...DOSE_DEPENDENT_INSULINS[insulin], ugCeil: UG_CEIL }
    : { tmaxI: INSULINS[insulin] };
}

/** The depot size (U) of half slowing when a patient gives none (spec §5.5). */
export const DEPOT_HALF = 40.0;

/**
 * How much longer absorption takes with `depotUnits` of insulin under the skin (spec §5.5): the
 * multiplier on tmaxI, 1 + depotSlow · D / (D + depotHalf). 1 for a patient without `depotSlow`.
 */
export function depotSlowing(p: Patient, depotUnits: number): number {
  const slow = p.depotSlow ?? 0;
  if (!(slow > 0)) return 1.0;
  const d = Math.max(depotUnits, 0.0);
  return 1.0 + (slow * d) / (d + (p.depotHalf ?? DEPOT_HALF));
}

/**
 * The two depots' steady contents (mU) at a constant delivery of `rate` mU/min with absorption
 * time `tmaxI` (before any slowing by the depot's own size).
 */
export function steadyDepots(p: Patient, rate: number, tmaxI = p.tmaxI): [number, number] {
  const f = p.fastFraction ?? 0;
  // S1 = rate·(1 − f)·tm and S2 = rate·tm, with tm = tmaxI · depotSlowing(S1 + S2): a fixed point.
  let tm = tmaxI;
  for (let n = 0; n < 200; n++) {
    const next = tmaxI * depotSlowing(p, (rate * (2 - f) * tm) / 1000.0);
    if (Math.abs(next - tm) < 1e-12) break;
    tm = next;
  }
  return [rate * (1 - f) * tm, rate * tm];
}

/**
 * Net glucose flux into plasma (mmol/kg/min) at glucose g (mmol/L) and a constant plasma
 * insulin (mU/L), with the insulin actions and the second glucose compartment settled.
 */
export function netFlux(p: Patient, iPlasma: number, g: number): number {
  const x1 = p.ks * p.sit * iPlasma;
  const x2 = p.ks * p.sid * iPlasma;
  const x3 = p.ks * p.sie * iPlasma;
  const q1 = g * p.vg;
  const q2 = (x1 * q1) / (p.k12 + x2);
  const f01c = g >= 4.5 ? p.f01 : (p.f01 * g) / 4.5;
  const fr = g >= p.renalThreshold ? p.renalRate * (g - p.renalThreshold) * p.vg : 0.0;
  return p.egp0 * Math.max(0.0, 1 - x3) - f01c - fr - x2 * q2;
}

/** Steady glucose (mmol/L) at a constant plasma insulin (mU/L); null if glucose would fall to zero. */
export function steadyState(p: Patient, iPlasma: number): number | null {
  let lo = 0.01;
  let hi = 80.0;
  if (netFlux(p, iPlasma, lo) < 0) return null;
  for (let n = 0; n < 80; n++) {
    const mid = (lo + hi) / 2;
    if (netFlux(p, iPlasma, mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
