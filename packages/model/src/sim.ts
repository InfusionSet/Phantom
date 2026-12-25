/**
 * The step function (model spec §3, §5, §6, §8.1): a fixed one-minute step, inputs held
 * constant over the minute, classical Runge–Kutta on the continuous states.
 *
 * Two glucose cores: the physiological core (Hovorka 2004 with the modifiers of §7.1), and
 * the mirror core (§3.2), which moves glucose by the loop's own arithmetic (ISF and CR) and
 * can take its insulin through one of the loops' action curves.
 */
import { CURVES, type CurveName } from './curves.js';
import { compensatedSum } from './num.js';
import { clearance, depotSlowing, steadyDepots, steadyState, type Patient } from './patient.js';
import { G_REF, MGDL_PER_MMOLL, MMOL_PER_G } from './units.js';

/** One absorption channel of a meal: its share of the carbs, its tmaxG (min) and its delay (min). */
export interface MealChannel {
  fraction: number;
  tmaxG: number;
  delay: number;
}

/** Meal types as absorption channels (§6.2). */
export const MEALS = {
  glucose: [{ fraction: 1.0, tmaxG: 20.0, delay: 0.0 }],
  fast: [{ fraction: 1.0, tmaxG: 30.0, delay: 0.0 }],
  mixed: [{ fraction: 1.0, tmaxG: 40.0, delay: 0.0 }],
  slow: [{ fraction: 1.0, tmaxG: 60.0, delay: 0.0 }],
  'high-fat': [
    { fraction: 0.4, tmaxG: 45.0, delay: 0.0 },
    { fraction: 0.6, tmaxG: 100.0, delay: 30.0 },
  ],
} as const satisfies Record<string, readonly MealChannel[]>;

export type MealType = keyof typeof MEALS;

export function isMealType(name: string): name is MealType {
  return Object.hasOwn(MEALS, name);
}

export type Core = 'physiological' | 'mirror';

/** A meal channel in the gut: it receives `mmol` at minute `start`. */
export interface GutChannel {
  tmaxG: number;
  start: number;
  mmol: number;
  delivered: boolean;
}

export interface SimOptions {
  /** Starting plasma glucose, mg/dL; default the steady glucose at the true basal. */
  g0?: number | undefined;
  core?: Core;
  /** The mirror core's ISF (mg/dL/U) and CR (g/U). */
  isf?: number;
  cr?: number;
}

/** Everything a Sim holds, as plain data: enough to carry on exactly where it stopped. */
export interface SimSnapshot {
  patient: Patient;
  core: Core;
  isf: number;
  cr: number;
  t: number;
  basal: number;
  trueBasal: number;
  y: number[];
  channels: GutChannel[];
  doses: [number, number][];
  pendingBolus: number;
  mS: number;
  mE: number;
  fEx: number;
  absorb: number;
  tmaxMult: number;
  z: number;
  gm: number;
  /** Absent in snapshots written before the digestion modifier existed: 1. */
  gutMult?: number;
}

/** State indices: q1, q2, s1, s2, i, x1, x2, x3, c; then (d1, d2) per meal channel. */
const Q1 = 0;
const S1 = 2;
const S2 = 3;
const I = 4;
const C = 8;
const BASE = 9;

/** A channel this small (mmol) after its carbs went in is dropped, so a long run stays small. */
const SPENT_MMOL = 1e-12;

export class Sim {
  readonly p: Patient;
  readonly core: Core;
  readonly isf: number;
  readonly cr: number;
  /** Simulated minutes since the start. */
  t = 0;
  /** Delivered basal, U/h. */
  basal: number;
  /** The basal the patient needs (the mirror core, and the history before minute 0). */
  trueBasal: number;
  y: number[];
  channels: GutChannel[] = [];
  /** (minute, units) delivered, for the curve stage of the mirror core. */
  doses: [number, number][] = [];
  pendingBolus = 0.0;
  /** The modifiers of §7.1. */
  mS = 1.0;
  mE = 1.0;
  fEx = 0.0;
  absorb = 1.0;
  tmaxMult = 1.0;
  /** Multiplies the gut's transfer rates: 1 normal, 0 digestion stopped (spec §7.1). */
  gutMult = 1.0;
  /** Counter-regulation state. */
  z = 0.0;
  /** Mirror core glucose, mmol/L. */
  gm: number;
  private lastUg = 0.0;

  constructor(p: Patient, basalUh: number, opts: SimOptions = {}) {
    const core = opts.core ?? 'physiological';
    if (core !== 'mirror' && p.insulin !== 'compartment') {
      throw new Error('a loop curve runs with the mirror core only');
    }
    this.p = p;
    this.core = core;
    this.isf = opts.isf ?? 50.0;
    this.cr = opts.cr ?? 10.0;
    this.basal = basalUh;
    this.trueBasal = basalUh;
    const rate = (basalUh * 1000) / 60.0;
    const iSs = rate / clearance(p);
    const g =
      opts.g0 !== undefined
        ? opts.g0 / MGDL_PER_MMOLL
        : steadyState(p, iSs) || G_REF / MGDL_PER_MMOLL;
    const x1 = p.ks * p.sit * iSs;
    const x2 = p.ks * p.sid * iSs;
    const x3 = p.ks * p.sie * iSs;
    const q1 = g * p.vg;
    const [s1, s2] =
      (p.depotSlow ?? 0) > 0 || (p.fastFraction ?? 0) > 0
        ? steadyDepots(p, rate)
        : [rate * p.tmaxI, rate * p.tmaxI];
    this.y = [q1, (x1 * q1) / (p.k12 + x2), s1, s2, iSs, x1, x2, x3, g];
    this.gm = g;
  }

  /** A bolus (U) delivered in the next step. */
  bolus(units: number): void {
    this.pendingBolus += units;
  }

  /**
   * Carbs eaten now. `tMult` stretches this meal's absorption time and `bMult` scales its
   * bioavailability (§7.6); bioavailability is capped at 1.
   */
  meal(
    grams: number,
    kind: MealType | readonly MealChannel[] = 'mixed',
    tMult = 1.0,
    bMult = 1.0,
  ): void {
    const b = Math.min(1.0, this.p.ag * bMult) / this.p.ag;
    const channels = typeof kind === 'string' ? MEALS[kind] : kind;
    for (const ch of channels) {
      this.channels.push({
        tmaxG: ch.tmaxG * tMult,
        start: this.t + ch.delay,
        mmol: grams * ch.fraction * MMOL_PER_G * b,
        delivered: false,
      });
      this.y.push(0.0, 0.0);
    }
  }

  /** Share of a steady infusion before minute 0 that still acts at minute t (curve stage). */
  private tail(t: number, curve: CurveName): number {
    if (t >= 720) return 0.0;
    const fn = CURVES[curve];
    const terms: number[] = [];
    for (let a = 0; a < 720; a++) terms.push(fn(t + a + 0.5).act);
    return compensatedSum(terms);
  }

  private deriv(y: readonly number[], u: number): [number[], number] {
    const p = this.p;
    const q1 = y[0] ?? 0;
    const q2 = y[1] ?? 0;
    const s1 = y[2] ?? 0;
    const s2 = y[3] ?? 0;
    const i = y[4] ?? 0;
    const x1 = y[5] ?? 0;
    const x2 = y[6] ?? 0;
    const x3 = y[7] ?? 0;
    const c = y[8] ?? 0;
    const g = q1 / p.vg;
    let ug = 0.0;
    const dgut: number[] = [];
    for (let k = 0; k < this.channels.length; k++) {
      const tmaxG = (this.channels[k] as GutChannel).tmaxG;
      const d1 = y[BASE + 2 * k] ?? 0;
      const d2 = y[BASE + 1 + 2 * k] ?? 0;
      dgut.push(-d1 / tmaxG, (d1 - d2) / tmaxG);
      ug += d2 / tmaxG;
    }
    ug /= p.weight;
    // Digestion slowed or stopped (§7.1), and the ceiling on gut flux (§6.4): both stretch
    // every channel's absorption time by the same factor, so no carbohydrate is lost.
    let gut = this.gutMult;
    const ceil = p.ugCeil ?? 0;
    if (ceil > 0 && ug * gut > ceil) gut = ceil / ug;
    if (gut !== 1.0) {
      for (let j = 0; j < dgut.length; j++) dgut[j] = (dgut[j] ?? 0) * gut;
      ug *= gut;
    }
    const f01c = g >= 4.5 ? p.f01 : (p.f01 * g) / 4.5;
    const fr = g >= p.renalThreshold ? p.renalRate * (g - p.renalThreshold) * p.vg : 0.0;
    const tm = p.tmaxI * this.tmaxMult * depotSlowing(p, (s1 + s2) / 1000.0);
    const fast = p.fastFraction ?? 0;
    const ds1 = fast > 0 ? u * (1 - fast) - s1 / tm : u - s1 / tm;
    const ds2 = fast > 0 ? u * fast + (s1 - s2) / tm : (s1 - s2) / tm;
    const di = s2 / tm / (p.vi * p.weight) - p.ke * i;
    const dx1 = p.ka1 * (p.ks * p.sit * i - x1);
    const dx2 = p.ka2 * (p.ks * p.sid * i - x2);
    const dx3 = p.ka3 * (p.ks * p.sie * i - x3);
    const e1 = x1 * this.mS;
    const e2 = x2 * this.mS;
    const e3 = x3 * this.mS;
    const egp = p.egp0 * this.mE * (1 + p.crGain * this.z) * Math.max(0.0, 1 - e3);
    const dq1 = -f01c - this.fEx * Math.min(1.0, g / 4.5) - e1 * q1 + p.k12 * q2 - fr + ug + egp;
    const dq2 = e1 * q1 - (p.k12 + e2) * q2;
    const dc = (g - c) / p.tauIsf;
    return [[dq1, dq2, ds1, ds2, di, dx1, dx2, dx3, dc, ...dgut], ug];
  }

  /** One simulated minute (§8.1 steps 2 to 5; the caller does step 1 before it). */
  step(): void {
    const p = this.p;
    for (let k = 0; k < this.channels.length; k++) {
      const ch = this.channels[k] as GutChannel;
      if (!ch.delivered && ch.start === this.t) {
        this.y[BASE + 2 * k] = (this.y[BASE + 2 * k] ?? 0) + ch.mmol * p.ag;
        ch.delivered = true;
      }
    }
    const u = (this.basal * this.absorb * 1000) / 60.0;
    const bol = this.pendingBolus * this.absorb;
    this.pendingBolus = 0.0;
    const fast = p.fastFraction ?? 0;
    if (fast > 0) {
      this.y[S1] = (this.y[S1] ?? 0) + bol * 1000.0 * (1 - fast);
      this.y[S2] = (this.y[S2] ?? 0) + bol * 1000.0 * fast;
    } else {
      this.y[S1] = (this.y[S1] ?? 0) + bol * 1000.0;
    }
    let iEff: number | null = null;
    if (p.insulin !== 'compartment') {
      // a loop curve (mirror core): the effective insulin rate, mU/min
      if (bol) this.doses.push([this.t, bol]);
      this.doses.push([this.t, (this.basal * this.absorb) / 60.0]);
      this.doses = this.doses.filter(([td]) => this.t - td < 720);
      const curve = CURVES[p.insulin];
      const tm = this.t + 0.5;
      iEff = compensatedSum(this.doses.map(([td, uu]) => uu * 1000.0 * curve(tm - td).act));
      iEff += ((this.trueBasal * 1000) / 60) * this.tail(this.t, p.insulin);
    }
    // counter-regulation, explicit Euler once a minute (§7.4)
    const gNow = (this.y[Q1] ?? 0) / p.vg;
    const drive = Math.max(0.0, (p.crThreshold - gNow) / p.crThreshold);
    this.z += (drive - this.z) / p.crTau;
    const y = this.y;
    const n = y.length;
    const [k1] = this.deriv(y, u);
    const [k2] = this.deriv(addScaled(y, k1, 0.5), u);
    const [k3] = this.deriv(addScaled(y, k2, 0.5), u);
    const [k4, ug4] = this.deriv(addScaled(y, k3, 1.0), u);
    this.lastUg = ug4;
    const next = new Array<number>(n);
    for (let j = 0; j < n; j++) {
      const v =
        (y[j] ?? 0) + ((k1[j] ?? 0) + 2 * (k2[j] ?? 0) + 2 * (k3[j] ?? 0) + (k4[j] ?? 0)) / 6.0;
      next[j] = Math.max(0.0, v);
    }
    this.y = next;
    if (this.core === 'mirror') {
      // §3.2: the loop's own arithmetic
      iEff ??= (this.y[I] ?? 0) * clearance(p);
      const excessUMin = (iEff - (this.trueBasal * 1000) / 60.0) / 1000.0;
      const raGMin = (this.lastUg * p.weight) / MMOL_PER_G / p.ag;
      this.gm += (-this.isf * excessUMin + (this.isf / this.cr) * raGMin) / MGDL_PER_MMOLL;
      this.gm = Math.max(this.gm, 0.5);
    }
    this.t += 1;
    this.dropSpentChannels();
  }

  private dropSpentChannels(): void {
    for (let k = this.channels.length - 1; k >= 0; k--) {
      const ch = this.channels[k] as GutChannel;
      const d = (this.y[BASE + 2 * k] ?? 0) + (this.y[BASE + 1 + 2 * k] ?? 0);
      if (ch.delivered && d < SPENT_MMOL) {
        this.channels.splice(k, 1);
        this.y.splice(BASE + 2 * k, 2);
      }
    }
  }

  /** Plasma glucose, mg/dL. */
  get g(): number {
    if (this.core === 'mirror') return this.gm * MGDL_PER_MMOLL;
    return ((this.y[Q1] ?? 0) / this.p.vg) * MGDL_PER_MMOLL;
  }

  /** Interstitial glucose, mg/dL. */
  get c(): number {
    return (this.y[C] ?? 0) * MGDL_PER_MMOLL;
  }

  /** Plasma insulin, mU/L. */
  get plasmaInsulin(): number {
    return this.y[I] ?? 0;
  }

  /** Insulin still in the subcutaneous depot, U. */
  get depotInsulin(): number {
    return ((this.y[S1] ?? 0) + (this.y[S2] ?? 0)) / 1000.0;
  }

  /** Carbs still to be absorbed, g (what is in the gut, and what is queued to enter it). */
  get carbsInGut(): number {
    let mmol = 0;
    for (let k = 0; k < this.channels.length; k++) {
      const ch = this.channels[k] as GutChannel;
      mmol += ch.delivered
        ? ((this.y[BASE + 2 * k] ?? 0) + (this.y[BASE + 1 + 2 * k] ?? 0)) / this.p.ag
        : ch.mmol;
    }
    return mmol / MMOL_PER_G;
  }

  /** Carbs entering the blood over the last step, g/min. */
  get carbAbsorption(): number {
    return (this.lastUg * this.p.weight) / MMOL_PER_G;
  }

  snapshot(): SimSnapshot {
    return {
      patient: { ...this.p },
      core: this.core,
      isf: this.isf,
      cr: this.cr,
      t: this.t,
      basal: this.basal,
      trueBasal: this.trueBasal,
      y: [...this.y],
      channels: this.channels.map((c) => ({ ...c })),
      doses: this.doses.map(([a, b]) => [a, b]),
      pendingBolus: this.pendingBolus,
      mS: this.mS,
      mE: this.mE,
      fEx: this.fEx,
      absorb: this.absorb,
      tmaxMult: this.tmaxMult,
      z: this.z,
      gm: this.gm,
      gutMult: this.gutMult,
    };
  }

  static restore(s: SimSnapshot): Sim {
    const sim = new Sim(s.patient, s.trueBasal, {
      g0: G_REF,
      core: s.core,
      isf: s.isf,
      cr: s.cr,
    });
    sim.t = s.t;
    sim.basal = s.basal;
    sim.y = [...s.y];
    sim.channels = s.channels.map((c) => ({ ...c }));
    sim.doses = s.doses.map(([a, b]) => [a, b]);
    sim.pendingBolus = s.pendingBolus;
    sim.mS = s.mS;
    sim.mE = s.mE;
    sim.fEx = s.fEx;
    sim.absorb = s.absorb;
    sim.tmaxMult = s.tmaxMult;
    sim.gutMult = s.gutMult ?? 1.0;
    sim.z = s.z;
    sim.gm = s.gm;
    return sim;
  }
}

function addScaled(a: readonly number[], b: readonly number[], f: number): number[] {
  const out = new Array<number>(a.length);
  for (let j = 0; j < a.length; j++) out[j] = (a[j] ?? 0) + f * (b[j] ?? 0);
  return out;
}
