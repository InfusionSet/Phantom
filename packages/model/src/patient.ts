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
