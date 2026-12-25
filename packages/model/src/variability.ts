/**
 * What the loop is not told (model spec §7.6). The response of the physiology is exact; on top
 * of it sit two seeded layers:
 *
 * - **drift**: insulin resistance moving through the day (a daily pattern, a nightly dawn dip,
 *   and two random walks). Strength 0 means the body needs exactly its stated basal.
 * - **disturbances**: things that happen to the person, each with a rate, a length and a
 *   severity, scaled by **chaos**. They can also be started by hand, with a chosen size.
 *
 * One random stream per source, so changing one source never alters another's draws. Call
 * tick(sim) once a simulated minute, before sim.step(); sim.t = 0 is midnight.
 */
import { clamp, compensatedSum } from './num.js';
import { Rng, streamSeed, type RngState } from './rng.js';
import { trapezoid } from './sensor.js';
import type { MealType, Sim } from './sim.js';

/** Drift settings at drift 1. */
export const DRIFT = {
  /** A "low" period's sensitivity is (1 − depth) × a "high" period's. */
  pattern_depth: 0.31,
  /** Nightly depth of the 03:00–08:00 sensitivity dip. */
  dawn_mean: 0.2,
  dawn_sd: 0.1,
  /** ln M_S hour to hour (Ornstein–Uhlenbeck). */
  sens_fast_sd: 0.1,
  sens_fast_tau: 180.0,
  /** ln M_S day to day. */
  sens_slow_sd: 0.15,
  sens_slow_tau: 1440.0,
} as const;

export const DEPTH_MAX = 0.6;

/**
 * Sensitivity by period of the day (morning 04:00–11:00, afternoon 11:00–17:00, evening and
 * night 17:00–04:00), h = high and l = low, with the share of people in each class.
 */
export const PATTERN_CLASSES = [
  ['hhh', 0.1],
  ['hhl', 0.05],
  ['hlh', 0.05],
  ['hll', 0.1],
  ['lhh', 0.2],
  ['lhl', 0.2],
  ['llh', 0.3],
] as const;

export type PatternClass = (typeof PATTERN_CLASSES)[number][0];

export function isPatternClass(v: string): v is PatternClass {
  return PATTERN_CLASSES.some(([c]) => c === v);
}

/** Minutes after midnight at which morning, afternoon and evening start. */
export const PATTERN_EDGES = [240, 660, 1020] as const;
/** Minutes over which one period's level passes into the next. */
export const PATTERN_BLEND = 60;

interface TimedSpec {
  rate: number;
  awake: boolean;
  minutes: readonly [number, number];
  sev: readonly [number, number];
}
interface CarbSpec {
  rate: number;
  awake: boolean;
  grams: readonly [number, number];
  kind: MealType;
}

/**
 * Disturbances at chaos 1: rate per day, and what a severity of 1 does. Severity is drawn
 * uniformly in `sev` and then multiplied by the chaos severity factor; lengths are drawn
 * uniformly in `minutes`. The order is the order of the draws within a minute.
 */
export const DISTURBANCES = {
  /** M_S × (1 − 0.20 s), M_E × (1 + 0.15 s) */
  stress: { rate: 0.4, awake: true, minutes: [60, 180], sev: [0.5, 1.5] },
  /** M_E × (1 + 1.00 s), a raised-cosine pulse */
  liver: { rate: 0.3, awake: false, minutes: [30, 90], sev: [0.5, 1.5] },
  /** M_S × (1 − 0.35 s) */
  illness: { rate: 0.02, awake: false, minutes: [720, 4320], sev: [0.6, 1.4] },
  /** light: F_ex 0.004 s, M_S to 1 + 0.15 s */
  activity: { rate: 3.0, awake: true, minutes: [10, 40], sev: [0.5, 1.5] },
  /** moderate: F_ex 0.012 s, M_S to 1 + 0.5 s */
  exercise: { rate: 0.15, awake: true, minutes: [20, 60], sev: [0.6, 1.2] },
  /** absorbed fraction × (1 − 0.30 s) */
  weak_site: { rate: 0.1, awake: false, minutes: [180, 720], sev: [0.5, 1.5] },
  /** carbs nobody entered */
  snack: { rate: 1.5, awake: true, grams: [3.0, 10.0], kind: 'fast' },
  /** a meal nobody entered */
  missed_meal: { rate: 0.15, awake: true, grams: [15.0, 40.0], kind: 'mixed' },
} as const satisfies Record<string, TimedSpec | CarbSpec>;

export type DisturbanceKind = keyof typeof DISTURBANCES;
export const DISTURBANCE_KINDS = Object.keys(DISTURBANCES) as DisturbanceKind[];
export type TimedKind = Exclude<DisturbanceKind, 'snack' | 'missed_meal'>;
export type CarbKind = 'snack' | 'missed_meal';

export function isDisturbanceKind(v: string): v is DisturbanceKind {
  return Object.hasOwn(DISTURBANCES, v);
}

export function isCarbKind(k: DisturbanceKind): k is CarbKind {
  return k === 'snack' || k === 'missed_meal';
}

/** Per-dose spreads at chaos 1, and the site's life in days. */
export const PER_DOSE = {
  meal_time_cv: 0.25,
  meal_bio_cv: 0.2,
  bolus_cv: 0.1,
  site_cv: 0.15,
  site_days: 3.0,
} as const;

export const LEVELS = {
  off: { drift: 0.0, chaos: 0.0 },
  low: { drift: 0.5, chaos: 0.5 },
  realistic: { drift: 1.0, chaos: 1.0 },
  high: { drift: 1.6, chaos: 2.0 },
} as const;

export type Level = keyof typeof LEVELS;

export function isLevel(v: string): v is Level {
  return Object.hasOwn(LEVELS, v);
}

/** One random stream per source, numbered as in the spec's tables. */
export const STREAMS = [
  'sens_fast',
  'sens_slow',
  'pattern',
  'dawn',
  'meal',
  'bolus',
  'site',
  'snack',
  'activity',
  'stress',
  'counting',
  'liver',
  'illness',
  'exercise',
  'weak_site',
  'missed_meal',
] as const;

export type StreamName = (typeof STREAMS)[number];

/** Settings that can be given one at a time over a level, by their names in the spec. */
export type SourceName =
  | keyof typeof DRIFT
  | keyof typeof PER_DOSE
  | `${DisturbanceKind}_rate`
  | `${TimedKind}_minutes`
  | `${TimedKind}_severity`
  | `${CarbKind}_grams`;

/** A disturbance kind's rate a day and the range of a drawn one's size. */
export interface DisturbanceRow {
  rate: number;
  minutes?: readonly [number, number];
  severity?: readonly [number, number];
  grams?: readonly [number, number];
}

export type SourceValue = number | readonly [number, number];
export type Sources = Partial<Record<SourceName, SourceValue>>;

/** Events that are only started by hand (spec §7.5, app plan §5.3). */
export const HAND_KINDS = [
  'sensitivity',
  'egp',
  'cycle',
  'site_failure',
  'site_change',
  'dawn',
  'digestion',
] as const;
export type HandKind = (typeof HAND_KINDS)[number];

export type EventKind = DisturbanceKind | HandKind;
export type EventSource = 'body' | 'hand';

/** A disturbance or event in force. */
export interface ActiveEvent {
  id: string;
  kind: Exclude<EventKind, CarbKind | 'site_change' | 'dawn'>;
  start: number;
  end: number;
  sev: number;
  source: EventSource;
  /**
   * sensitivity, egp, cycle, digestion: the multiplier at full effect; site_failure: the fraction
   * still arriving.
   */
  factor?: number;
  /** sensitivity, egp, digestion, site_failure: minutes to reach full effect (and to leave it). */
  ramp?: number;
  /** exercise: 'hard' adds the liver burst of §7.2. */
  intensity?: 'moderate' | 'hard';
}

/** Every event that started: the minute, the kind, its length in minutes or grams, its severity. */
export interface LogEntry {
  id: string;
  t: number;
  kind: EventKind;
  /** minutes for a timed event, grams for carbs, the multiplier or depth for a site change or dawn */
  amount: number;
  sev: number;
  source: EventSource;
  mealType?: MealType;
}

export interface VariabilityOptions {
  level?: Level;
  /** 0 to 2: how strongly resistance moves through the day. */
  drift?: number;
  /** 0 upward: how often and how hard disturbances come. */
  chaos?: number;
  /** A class name, or 'draw' (from the seed). */
  pattern?: PatternClass | 'draw';
  /** Single settings over the level. */
  sources?: Sources;
}

/** The factor chaos puts on every drawn severity and on unannounced grams. */
export function chaosSeverity(chaos: number): number {
  return Math.min(1.5, 0.5 + 0.5 * chaos);
}

/**
 * Sensitivity factor for each minute of the day for a class such as 'llh', scaled so that the
 * insulin need (1 / factor) averages 1 over the day: the stated basal is right on average and
 * wrong most of the time.
 */
export function dailyPattern(cls: PatternClass, depth: number): number[] {
  const level = [...cls].map((ch) => (ch === 'h' ? 1.0 : 1.0 - depth));
  const [e0, e1, e2] = PATTERN_EDGES;
  const raw: number[] = [];
  for (let tod = 0; tod < 1440; tod++) {
    const period = e0 <= tod && tod < e1 ? 0 : e1 <= tod && tod < e2 ? 1 : 2;
    let v = level[period] ?? 1;
    for (let i = 0; i < PATTERN_EDGES.length; i++) {
      const x = tod - ((PATTERN_EDGES[i] ?? 0) - PATTERN_BLEND / 2.0);
      if (x >= 0 && x < PATTERN_BLEND) {
        const a = level[(i + 2) % 3] ?? 1; // the period before the edge
        const b = level[i] ?? 1; // the one after
        v = a + (b - a) * 0.5 * (1 - Math.cos((Math.PI * x) / PATTERN_BLEND));
      }
    }
    raw.push(v);
  }
  const need = compensatedSum(raw.map((v) => 1.0 / v)) / 1440.0;
  return raw.map((v) => v * need);
}

/**
 * The modifier ranges of spec §7.1. Values given by hand are checked against them; the drawn
 * causes are not held to them (see tick()).
 */
export const MODIFIER_RANGES = {
  mS: [0.2, 5],
  mE: [0.3, 3],
  fEx: [0, 0.03],
  absorb: [0, 1],
  tmaxMult: [0.5, 2],
  gutMult: [0, 1],
} as const;

export interface VariabilitySnapshot {
  seed: string;
  options: VariabilityOptions;
  streams: Record<StreamName, RngState>;
  uFast: number;
  uSlow: number;
  pattern: PatternClass;
  site: number;
  dawn: number;
  active: ActiveEvent[];
  log: LogEntry[];
  counter: number;
}

type Settings = Record<keyof typeof DRIFT | keyof typeof PER_DOSE, number>;

export class Variability {
  readonly seed: bigint;
  drift = 0;
  chaos = 0;
  pattern: PatternClass = 'hhh';
  /** The sensitivity factor of the daily pattern for each minute of the day; null when flat. */
  curve: number[] | null = null;
  /** The walks: ln M_S hour to hour and day to day. */
  uFast: number;
  uSlow: number;
  /** This site's multiplier on tmaxI. */
  site: number;
  /** Tonight's dawn depth. */
  dawn = 0.0;
  active: ActiveEvent[] = [];
  log: LogEntry[] = [];
  /** The modifiers set by the last tick, before they reach the sim. */
  readonly now = { mS: 1, mE: 1, fEx: 0, absorb: 1, tmaxMult: 1, dawn: 0, pattern: 1 };

  private options: VariabilityOptions;
  private s!: Settings;
  private rate!: Record<DisturbanceKind, number>;
  private minutes!: Record<TimedKind, readonly [number, number]>;
  private sevRange!: Record<DisturbanceKind, readonly [number, number]>;
  private depth = 0;
  private dawnMean = 0;
  private dawnSd = 0;
  private fastSd = 0;
  private slowSd = 0;
  private sev = 1;
  private readonly r: Record<StreamName, Rng>;
  private counter = 0;
  private patternDrawn = false;

  constructor(seed: bigint | number = 1, options: VariabilityOptions = {}) {
    this.seed = BigInt(seed);
    this.options = { ...options };
    this.applyOptions();
    const r = {} as Record<StreamName, Rng>;
    STREAMS.forEach((name, i) => (r[name] = new Rng(streamSeed(this.seed, i))));
    this.r = r;
    this.uFast = this.fastSd * r.sens_fast.normal();
    this.uSlow = this.slowSd * r.sens_slow.normal();
    this.choosePattern();
    this.site = Math.exp(this.s.site_cv * this.chaos * r.site.normal());
    this.newNight();
  }

  /** The options in force. */
  get settings(): VariabilityOptions {
    return { ...this.options, sources: { ...this.options.sources } };
  }

  /**
   * Each kind's rate a day and the sizes a drawn one takes, in force (after chaos and the
   * sources): length and severity for a timed kind, grams for carbs.
   */
  get table(): Record<DisturbanceKind, DisturbanceRow> {
    const out = {} as Record<DisturbanceKind, DisturbanceRow>;
    for (const k of DISTURBANCE_KINDS) {
      const range = this.sevRange[k];
      const scaled = [range[0] * this.sev, range[1] * this.sev] as const;
      out[k] = isCarbKind(k)
        ? { rate: this.rate[k], grams: scaled }
        : { rate: this.rate[k], minutes: this.minutes[k], severity: scaled };
    }
    return out;
  }

  /**
   * Change the strengths, the pattern or single settings while running. The random streams
   * and the walks' positions carry on; nothing is re-drawn except a pattern newly set to 'draw'.
   * With `replace`, the options given are the whole set; otherwise they are merged in.
   */
  configure(options: VariabilityOptions, replace = false): void {
    const prevPattern = this.options.pattern ?? 'draw';
    this.options = replace
      ? { ...options, sources: { ...options.sources } }
      : { ...this.options, ...options, sources: options.sources ?? this.options.sources ?? {} };
    if (!replace && options.level !== undefined) {
      if (options.drift === undefined) delete this.options.drift;
      if (options.chaos === undefined) delete this.options.chaos;
    }
    this.applyOptions();
    if ((options.pattern ?? (replace ? 'draw' : prevPattern)) !== prevPattern) {
      this.patternDrawn = false;
      this.choosePattern();
    } else {
      this.curve = this.depth > 0 ? dailyPattern(this.pattern, this.depth) : null;
    }
    if (!this.drift) this.dawn = 0.0;
  }

  private applyOptions(): void {
    const o = this.options;
    const lv = LEVELS[o.level ?? 'realistic'];
    const d = o.drift ?? lv.drift;
    const c = o.chaos ?? lv.chaos;
    this.drift = d;
    this.chaos = c;
    const src = o.sources ?? {};
    const num = (name: string, fallback: number): number => {
      const v = (src as Record<string, SourceValue | undefined>)[name];
      return typeof v === 'number' ? v : fallback;
    };
    const range = (
      name: string,
      fallback: readonly [number, number],
    ): readonly [number, number] => {
      const v = (src as Record<string, SourceValue | undefined>)[name];
      return Array.isArray(v) ? (v as readonly [number, number]) : fallback;
    };
    const s = {} as Settings;
    for (const [k, v] of Object.entries({ ...DRIFT, ...PER_DOSE })) {
      s[k as keyof Settings] = num(k, v);
    }
    this.s = s;
    const rate = {} as Record<DisturbanceKind, number>;
    const minutes = {} as Record<TimedKind, readonly [number, number]>;
    const sevRange = {} as Record<DisturbanceKind, readonly [number, number]>;
    for (const k of DISTURBANCE_KINDS) {
      const spec: TimedSpec | CarbSpec = DISTURBANCES[k];
      rate[k] = num(`${k}_rate`, spec.rate) * c;
      if ('minutes' in spec) {
        minutes[k as TimedKind] = range(`${k}_minutes`, spec.minutes);
        sevRange[k] = range(`${k}_severity`, spec.sev);
      } else {
        // for carbs the size is grams
        sevRange[k] = range(`${k}_grams`, spec.grams);
      }
    }
    this.rate = rate;
    this.minutes = minutes;
    this.sevRange = sevRange;
    this.depth = Math.min(DEPTH_MAX, s.pattern_depth * d);
    this.dawnMean = s.dawn_mean * Math.min(d, 1.0);
    this.dawnSd = s.dawn_sd * d;
    this.fastSd = s.sens_fast_sd * d;
    this.slowSd = s.sens_slow_sd * d;
    this.sev = chaosSeverity(c);
  }

  private choosePattern(): void {
    const want = this.options.pattern ?? 'draw';
    if (want === 'draw') {
      if (!this.patternDrawn) {
        const u = this.r.pattern.uniform();
        let acc = 0.0;
        let name: PatternClass = 'llh';
        for (const [cls, share] of PATTERN_CLASSES) {
          acc += share;
          name = cls;
          if (u < acc) break;
        }
        this.pattern = name;
        this.patternDrawn = true;
      }
    } else {
      this.pattern = want;
    }
    this.curve = this.depth > 0 ? dailyPattern(this.pattern, this.depth) : null;
  }

  private newNight(): void {
    this.dawn = this.drift
      ? Math.min(0.45, Math.max(0.0, this.dawnMean + this.dawnSd * this.r.dawn.normal()))
      : 0.0;
  }

  private static ou(u: number, sd: number, tau: number, rng: Rng): number {
    const a = Math.exp(-1.0 / tau);
    return u * a + sd * Math.sqrt(1 - a * a) * rng.normal();
  }

  /** This meal's absorption-time and bioavailability multipliers (stream 4). */
  mealFactors(): [number, number] {
    if (!this.chaos) return [1.0, 1.0];
    const r = this.r.meal;
    const c = this.chaos;
    const t = Math.exp(this.s.meal_time_cv * c * r.normal());
    const b = Math.exp(this.s.meal_bio_cv * c * r.normal());
    return [t, b];
  }

  /** This bolus's absorbed-fraction multiplier (stream 5). */
  bolusFactor(): number {
    return this.chaos ? Math.exp(this.s.bolus_cv * this.chaos * this.r.bolus.normal()) : 1.0;
  }

  /** The carb-counting stream (10), for scenarios that model a person's counting error. */
  get countingStream(): Rng {
    return this.r.counting;
  }

  private nextId(): string {
    this.counter += 1;
    return `e${this.counter}`;
  }

  /**
   * Make a disturbance start now. With no size given it is drawn from the kind's own stream:
   * the length first, then the severity; grams for carbs.
   */
  start(
    kind: DisturbanceKind,
    sim: Sim,
    size: {
      minutes?: number | undefined;
      sev?: number | undefined;
      grams?: number | undefined;
      mealType?: MealType | undefined;
      intensity?: 'moderate' | 'hard' | undefined;
      source?: EventSource;
    } = {},
  ): LogEntry {
    const r = this.r[kind];
    const source = size.source ?? 'hand';
    const spec: TimedSpec | CarbSpec = DISTURBANCES[kind];
    if ('grams' in spec) {
      let grams = size.grams;
      if (grams === undefined) {
        const [lo, hi] = this.sevRange[kind];
        grams = (lo + (hi - lo) * r.uniform()) * this.sev;
      }
      const mealType = size.mealType ?? spec.kind;
      sim.meal(grams, mealType, ...this.mealFactors());
      const entry: LogEntry = {
        id: this.nextId(),
        t: sim.t,
        kind,
        amount: grams,
        sev: 1.0,
        source,
        mealType,
      };
      this.log.push(entry);
      return entry;
    }
    const tk = kind as TimedKind;
    let minutes = size.minutes;
    if (minutes === undefined) {
      const [lo, hi] = this.minutes[tk];
      minutes = Math.trunc(lo + (hi - lo) * r.uniform());
    }
    let sev = size.sev;
    if (sev === undefined) {
      const [lo, hi] = this.sevRange[kind];
      sev = (lo + (hi - lo) * r.uniform()) * this.sev;
    }
    const id = this.nextId();
    const ev: ActiveEvent = { id, kind: tk, start: sim.t, end: sim.t + minutes, sev, source };
    if (kind === 'exercise' && size.intensity) ev.intensity = size.intensity;
    this.active.push(ev);
    const entry: LogEntry = { id, t: sim.t, kind, amount: minutes, sev, source };
    this.log.push(entry);
    return entry;
  }

  /**
   * Start an event that only happens by hand.
   * - sensitivity, egp: M_S or M_E × factor for `minutes`, in and out over `ramp` minutes;
   * - digestion: the gut's rates × factor (0 to 1; 0 stops digestion) for `minutes`, in and out
   *   over `ramp` minutes. Carbohydrate already eaten waits in the gut and absorbs afterwards;
   * - cycle: M_S × factor for `minutes`, in and out over 12 hours;
   * - site_failure: the absorbed fraction falls to `factor` over `ramp` minutes and stays there
   *   for `minutes` (until the set is changed);
   * - site_change: this site's multiplier on tmaxI becomes `factor` now;
   * - dawn: tonight's dawn depth becomes `factor`.
   */
  startHand(
    kind: HandKind,
    sim: Sim,
    opts: { factor: number; minutes?: number; ramp?: number },
  ): LogEntry {
    const id = this.nextId();
    const t = sim.t;
    if (kind === 'site_change') {
      this.site = clamp(opts.factor, MODIFIER_RANGES.tmaxMult[0], MODIFIER_RANGES.tmaxMult[1]);
      // a new set ends a failing one
      for (const a of this.active)
        if (a.kind === 'site_failure' || a.kind === 'weak_site') a.end = Math.min(a.end, t);
      const e: LogEntry = { id, t, kind, amount: this.site, sev: 1.0, source: 'hand' };
      this.log.push(e);
      return e;
    }
    if (kind === 'dawn') {
      this.dawn = clamp(opts.factor, 0, DEPTH_MAX);
      const e: LogEntry = { id, t, kind, amount: this.dawn, sev: 1.0, source: 'hand' };
      this.log.push(e);
      return e;
    }
    const minutes = opts.minutes ?? 60;
    const ramp = opts.ramp ?? (kind === 'cycle' ? 720 : 0);
    this.active.push({
      id,
      kind,
      start: t,
      end: t + minutes,
      sev: 1.0,
      source: 'hand',
      factor: opts.factor,
      ramp,
    });
    const e: LogEntry = { id, t, kind, amount: minutes, sev: opts.factor, source: 'hand' };
    this.log.push(e);
    return e;
  }

  /** End an event now; it fades out as its shape says. */
  cancel(id: string, t: number): boolean {
    const a = this.active.find((x) => x.id === id);
    if (!a) return false;
    if (a.kind === 'liver') {
      this.active = this.active.filter((x) => x !== a);
      return true;
    }
    a.end = Math.min(a.end, t);
    return true;
  }

  /** Set one of the two walks to an offset of ln M_S now; it drifts back from there. */
  setWalk(which: 'hour' | 'day', offset: number): void {
    if (which === 'hour') this.uFast = offset;
    else this.uSlow = offset;
  }

  /** The next site change, in simulated minutes from 0, when chaos is on. */
  nextSiteChange(t: number): number | null {
    if (!this.chaos) return null;
    const every = Math.trunc(this.s.site_days * 1440);
    return (Math.floor(t / every) + 1) * every;
  }

  tick(sim: Sim): void {
    const s = this.s;
    const t = sim.t;
    const tod = ((t % 1440) + 1440) % 1440;
    if (this.drift) {
      this.uFast = Variability.ou(this.uFast, this.fastSd, s.sens_fast_tau, this.r.sens_fast);
      this.uSlow = Variability.ou(this.uSlow, this.slowSd, s.sens_slow_tau, this.r.sens_slow);
      if (tod === 0 && t > 0) this.newNight();
    }
    if (this.chaos) {
      if (t > 0 && t % Math.trunc(s.site_days * 1440) === 0) {
        this.site = Math.exp(s.site_cv * this.chaos * this.r.site.normal());
      }
      const awake = tod >= 420 && tod < 1320; // 07:00 to 22:00: 900 minutes
      for (const kind of DISTURBANCE_KINDS) {
        const spec = DISTURBANCES[kind];
        const rate = this.rate[kind];
        if (rate > 0 && (awake || !spec.awake)) {
          if (this.r[kind].uniform() < rate / (spec.awake ? 900.0 : 1440.0)) {
            this.start(kind, sim, { source: 'body' });
          }
        }
      }
    }
    const dawn =
      tod >= 180 && tod <= 480
        ? this.dawn * 0.5 * (1 - Math.cos((2 * Math.PI * (tod - 180)) / 300))
        : 0.0;
    const pattern = this.curve ? (this.curve[tod] ?? 1) : 1.0;
    let mS = Math.exp(this.uFast + this.uSlow) * (1 - dawn) * pattern;
    let mE = 1.0;
    let fEx = 0.0;
    let absorb = 1.0;
    let gut = 1.0;
    const keep: ActiveEvent[] = [];
    for (const a of this.active) {
      const { start: t0, end: t1, sev } = a;
      let alive: boolean;
      switch (a.kind) {
        case 'stress': {
          const e = trapezoid(t, t0, t1, 10, 20);
          mS *= 1 - 0.2 * sev * e;
          mE *= 1 + 0.15 * sev * e;
          alive = t < t1 + 20;
          break;
        }
        case 'liver': {
          const e = t < t1 ? 0.5 * (1 - Math.cos((2 * Math.PI * (t - t0)) / (t1 - t0))) : 0.0;
          mE *= 1 + 1.0 * sev * e;
          alive = t < t1;
          break;
        }
        case 'illness': {
          const e = trapezoid(t, t0, t1, 180, 360);
          mS *= 1 - 0.35 * sev * e;
          alive = t < t1 + 360;
          break;
        }
        case 'activity':
        case 'exercise': {
          // §7.2: light, moderate
          const [fex, top, tau] =
            a.kind === 'activity' ? [0.004, 0.15, 180.0] : [0.012, 0.5, 360.0];
          let gain: number;
          if (t < t1) {
            fEx += fex * sev;
            gain = (top * sev * (t - t0)) / (t1 - t0);
          } else {
            gain = top * sev * Math.exp(-(t - t1) / tau);
          }
          mS *= 1 + gain;
          alive = t < t1 || gain > 0.005;
          if (a.intensity === 'hard') {
            // hard effort: liver output × 1.6 for the effort and 30 minutes after
            if (t < t1 + 30) mE *= 1.6;
            alive = alive || t < t1 + 30;
          }
          break;
        }
        case 'weak_site': {
          const e = trapezoid(t, t0, t1, 30, 30);
          absorb *= 1 - 0.3 * sev * e;
          alive = t < t1 + 30;
          break;
        }
        case 'sensitivity':
        case 'egp':
        case 'cycle': {
          const ramp = a.ramp ?? 0;
          const e = trapezoid(t, t0, t1, ramp, ramp);
          const m = 1 + ((a.factor ?? 1) - 1) * e;
          if (a.kind === 'egp') mE *= m;
          else mS *= m;
          alive = t < t1 + ramp;
          break;
        }
        case 'digestion': {
          const ramp = a.ramp ?? 0;
          const e = trapezoid(t, t0, t1, ramp, ramp);
          gut *= 1 + (clamp(a.factor ?? 1, 0, 1) - 1) * e;
          alive = t < t1 + ramp;
          break;
        }
        case 'site_failure': {
          const e = trapezoid(t, t0, t1, a.ramp ?? 0, 0);
          absorb *= 1 - (1 - (a.factor ?? 0)) * e;
          alive = t < t1;
          break;
        }
      }
      if (alive) keep.push(a);
    }
    this.active = keep;
    // The modifiers are passed on as the causes make them, as the reference does: at chaos 2
    // a liver burst alone takes M_E past the 3 of spec §7.1's table. Only the absorbed
    // fraction is held to 0–1, which the drawn causes never leave.
    sim.mS = mS;
    sim.mE = mE;
    sim.fEx = fEx;
    sim.absorb = clamp(absorb, 0, 1);
    sim.tmaxMult = this.site;
    sim.gutMult = clamp(gut, 0, 1);
    Object.assign(this.now, {
      mS: sim.mS,
      mE: sim.mE,
      fEx: sim.fEx,
      absorb: sim.absorb,
      tmaxMult: sim.tmaxMult,
      dawn,
      pattern,
    });
  }

  snapshot(): VariabilitySnapshot {
    const streams = {} as Record<StreamName, RngState>;
    for (const n of STREAMS) streams[n] = this.r[n].snapshot();
    return {
      seed: this.seed.toString(),
      options: this.settings,
      streams,
      uFast: this.uFast,
      uSlow: this.uSlow,
      pattern: this.pattern,
      site: this.site,
      dawn: this.dawn,
      active: this.active.map((a) => ({ ...a })),
      log: this.log.map((e) => ({ ...e })),
      counter: this.counter,
    };
  }

  static restore(s: VariabilitySnapshot): Variability {
    const v = new Variability(BigInt(s.seed), { ...s.options, pattern: s.pattern });
    v.options = { ...s.options };
    for (const n of STREAMS) (v.r as Record<StreamName, Rng>)[n] = Rng.restore(s.streams[n]);
    v.uFast = s.uFast;
    v.uSlow = s.uSlow;
    v.pattern = s.pattern;
    v.patternDrawn = true;
    v.curve = v.depth > 0 ? dailyPattern(v.pattern, v.depth) : null;
    v.site = s.site;
    v.dawn = s.dawn;
    v.active = s.active.map((a) => ({ ...a }));
    v.log = s.log.map((e) => ({ ...e }));
    v.counter = s.counter;
    return v;
  }
}
