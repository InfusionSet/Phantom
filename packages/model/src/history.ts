/**
 * Weeks of made-up past glucose for a fresh Nightscout: a person on a pump with no loop, living
 * an ordinary routine. Three meals a day at roughly the same times, snacks some days, a bolus for
 * each meal from a carb count that is never quite right, corrections when high, a few grams of
 * glucose when low, and now and then a late or forgotten bolus. Some days go worse than others.
 * The body's own variability (resistance drift through the day, disturbances, the pump site) and
 * the sensor's error come from the same model as the live patient. A new sensor every 10 days,
 * with a 2-hour warm-up gap.
 *
 * Deterministic: the same seed, patient, days and start give the same readings. Pure: no clock,
 * no files.
 */
import { fit, PRESETS, type PresetName } from './fit.js';
import { insulinParameters } from './patient.js';
import { Rng, streamSeed } from './rng.js';
import { Sensor, SensorFaults } from './sensor.js';
import { Sim, type MealType } from './sim.js';
import { Variability, type Level } from './variability.js';

/** Readings are kept within what a CGM shows as a number. */
export const HISTORY_MIN = 40;
export const HISTORY_MAX = 400;
/** The longest history the generator makes, days. */
export const HISTORY_MAX_DAYS = 60;
/**
 * The fastest change shown between readings 5 minutes apart, mg/dL per minute. Glucose seldom
 * moves faster than 3 and the sensors smooth what does; the model's noise on top of a fast rise
 * can briefly read faster, so a reading is held to this from the one before.
 */
export const HISTORY_MAX_RATE = 4;

/** Random streams of the routine and the sensors, clear of the body's (0–15) and sensor events (16). */
const ROUTINE_STREAM = 40;
const SENSOR_STREAM = 41;
const SENSOR_DAYS = 10;
const WARMUP_MINUTES = 120;

export interface HistoryOptions {
  seed: number;
  /** Days of readings, 1 to 60. */
  days: number;
  /** A preset patient; default adult-average. */
  patient?: PresetName;
  /** The body's variability; default realistic. */
  level?: Level;
  /**
   * Large doses and large meals absorb more slowly (docs/model.md §5.5, §6.4); default false, the
   * published model.
   */
  doseEffects?: boolean;
  /**
   * Local minute of the day (0–1439) at history minute `m` (negative for the day the body runs
   * before the history starts). Default `m mod 1440`: the history starts at local midnight. The
   * server passes its time zone's, so meals stay at the same clock time across a change to or
   * from summer time.
   */
  minuteOfDay?: (m: number) => number;
  /** Day of the week of history day 0, 0 = Sunday (as Date.getDay); default 1. */
  startWeekday?: number;
}

export interface HistoryReading {
  /** Minutes from the start of the history (a multiple of 5). */
  minute: number;
  /** mg/dL, a whole number in 40–400. */
  sgv: number;
}

/** What happened on each day, for the log and the tests. */
export interface HistoryDay {
  day: number;
  kind: 'good' | 'ordinary' | 'rough';
  carbs: number;
  insulin: number;
}

export interface HistoryResult {
  readings: HistoryReading[];
  days: HistoryDay[];
  stats: HistoryStats;
}

export interface HistoryStats {
  count: number;
  mean: number;
  sd: number;
  /** Coefficient of variation, %. */
  cv: number;
  /** % of readings below 54, 54–69, 70–180, 181–250, above 250 mg/dL. */
  veryLow: number;
  low: number;
  inRange: number;
  high: number;
  veryHigh: number;
  /** Glucose management indicator, %. */
  gmi: number;
  /** The largest change between readings 5 minutes apart, mg/dL per minute. */
  maxRate: number;
  min: number;
  max: number;
}

interface Meal {
  /** Run minute the food is eaten. */
  at: number;
  grams: number;
  type: MealType;
  /** Minutes after eating the bolus is given; null for none. */
  bolusAfter: number | null;
}

type DayKind = HistoryDay['kind'];

function between(r: Rng, lo: number, hi: number): number {
  return lo + (hi - lo) * r.uniform();
}

/** The day's meals, in run minutes, given the run minute of the day's local midnight. */
function planDay(r: Rng, midnight: number, kind: DayKind, weekend: boolean): Meal[] {
  const rough = kind === 'rough';
  const meals: Meal[] = [];
  const bolus = (late: number, missed: number): number | null => {
    const u = r.uniform();
    if (u < missed) return null;
    if (u < missed + late) return Math.round(between(r, 20, 50));
    return 0;
  };
  const late = rough ? 0.3 : 0.08;
  const missed = rough ? 0.12 : 0.02;
  const add = (clock: number, spread: number, lo: number, hi: number, type: MealType): void => {
    const at = midnight + Math.round(clock + spread * (2 * r.uniform() - 1));
    meals.push({
      at,
      grams: Math.round(between(r, lo, hi)),
      type,
      bolusAfter: bolus(late, missed),
    });
  };
  if (r.uniform() > (weekend ? 0.25 : 0.12)) {
    add(weekend ? 510 : 420, 45, 25, 60, 'mixed');
  }
  add(weekend ? 780 : 735, 45, 35, 75, 'mixed');
  if (r.uniform() < (rough ? 0.6 : 0.35)) {
    const at = midnight + Math.round(between(r, 870, 1000));
    const grams = Math.round(between(r, 12, 30));
    // Snacks are bolused less often than meals.
    meals.push({ at, grams, type: 'fast', bolusAfter: r.uniform() < 0.6 ? 0 : null });
  }
  add(weekend ? 1140 : 1110, 50, 45, 95, rough && r.uniform() < 0.5 ? 'slow' : 'mixed');
  if (r.uniform() < (rough ? 0.35 : 0.15)) {
    const at = midnight + Math.round(between(r, 1260, 1340));
    meals.push({ at, grams: Math.round(between(r, 15, 30)), type: 'mixed', bolusAfter: 0 });
  }
  return meals.sort((a, b) => a.at - b.at);
}

/**
 * The history, readings every 5 minutes from minute 0 to `days · 1440` (gaps left out). The body
 * runs for a day first, so the first reading has a past of insulin and food behind it.
 */
export function generateHistory(opts: HistoryOptions): HistoryResult {
  const days = Math.floor(opts.days);
  if (!(days >= 1 && days <= HISTORY_MAX_DAYS)) {
    throw new RangeError(`days must be 1 to ${HISTORY_MAX_DAYS}`);
  }
  const lead = 1440;
  const local = opts.minuteOfDay ?? ((m: number) => ((m % 1440) + 1440) % 1440);
  /** Local minute of the day at run minute m (run minute 0 is a day before the history). */
  const tod = (m: number): number => local(m - lead);
  const startWeekday = opts.startWeekday ?? 1;
  const target = PRESETS[opts.patient ?? 'adult-average'];
  const patient = opts.doseEffects
    ? fit(target, { over: insulinParameters('rapid', true) })
    : fit(target);
  const { isf, cr } = target;
  const seed = opts.seed;
  const total = lead + days * 1440;

  const sim = new Sim(patient, target.basal);
  const v = new Variability(seed, { level: opts.level ?? 'realistic' });
  const faults = new SensorFaults(seed, { chaos: v.chaos });
  const routine = new Rng(streamSeed(seed, ROUTINE_STREAM));
  const counting = v.countingStream;
  let sensor = new Sensor(streamSeed(seed, SENSOR_STREAM));
  let sensorNo = 0;
  // The first sensor is part-way through its life when the history starts.
  let nextSensor = lead + Math.round(routine.uniform() * SENSOR_DAYS) * 1440 + 600;

  const readings: HistoryReading[] = [];
  const dayLog: HistoryDay[] = [];
  let meals: Meal[] = [];
  let planned = -1;
  let dayKind: DayKind = 'ordinary';
  const bolusQueue: { at: number; units: number }[] = [];
  let lastBolus = -999;
  let lastTreat = -999;
  let warmupUntil = -1;
  let cgm: number | null = null;

  const bolus = (units: number): void => {
    if (units <= 0.05) return;
    const u = Math.round(units * 20) / 20; // a pump gives 0.05 U steps
    sim.bolus(u * v.bolusFactor());
    lastBolus = sim.t;
    const d = dayLog.at(-1);
    if (d !== undefined && sim.t >= lead) d.insulin += u;
  };

  for (let m = 0; m < total; m++) {
    // A new local day: plan it.
    // History day of this minute's local date (-1 for the day before the history).
    const midnight = m - tod(m);
    const day = Math.floor((midnight - lead + 720) / 1440);
    if (day !== planned) {
      planned = day;
      const u = routine.uniform();
      dayKind = u < 0.12 ? 'rough' : u < 0.45 ? 'ordinary' : 'good';
      const weekday = (((startWeekday + day) % 7) + 7) % 7;
      meals = planDay(routine, midnight, dayKind, weekday === 0 || weekday === 6);
      if (day >= 0) dayLog.push({ day, kind: dayKind, carbs: 0, insulin: 0 });
    }
    // Meals and their boluses.
    while (meals.length > 0 && (meals[0]?.at ?? Infinity) <= m) {
      const meal = meals.shift() as Meal;
      sim.meal(meal.grams, meal.type, ...v.mealFactors());
      const d = dayLog.at(-1);
      if (d !== undefined && m >= lead) d.carbs += meal.grams;
      if (meal.bolusAfter !== null) {
        const sd = dayKind === 'rough' ? 0.35 : 0.25;
        const counted = meal.grams * Math.exp(-0.083 + sd * counting.normal());
        bolusQueue.push({ at: m + meal.bolusAfter, units: counted / cr });
      }
    }
    for (let i = bolusQueue.length - 1; i >= 0; i--) {
      const b = bolusQueue[i];
      if (b !== undefined && b.at <= m) {
        // The person adds a correction to a meal bolus when the CGM says high.
        const correction = cgm !== null && cgm > 150 ? (cgm - 110) / isf : 0;
        bolus(b.units + correction);
        bolusQueue.splice(i, 1);
      }
    }
    // Corrections and treating lows, from what the CGM shows.
    if (cgm !== null) {
      const highAt = dayKind === 'rough' ? 260 : 220;
      const awake = tod(m) >= 390 && tod(m) < 1380;
      if (awake && cgm > highAt && m - lastBolus >= 180 && routine.uniform() < 0.1) {
        bolus((cgm - 120) / isf);
      }
      if (cgm < 70 && m - lastTreat >= 20) {
        const grams = routine.uniform() < 0.3 ? 25 : 15;
        sim.meal(grams, 'glucose', ...v.mealFactors());
        lastTreat = m;
      }
    }
    // A new sensor, with its warm-up gap.
    if (m === nextSensor) {
      sensorNo += 1;
      sensor = new Sensor(streamSeed(seed, SENSOR_STREAM + sensorNo));
      warmupUntil = m + WARMUP_MINUTES;
      nextSensor = m + SENSOR_DAYS * 1440 + Math.round(between(routine, -180, 180));
    }

    v.tick(sim);
    faults.tick(sim.t);
    sim.step();
    if (sim.t % 5 === 0) {
      const raw = faults.apply(sim.t, sensor.raw(sim.c));
      if (raw === null || sim.t < warmupUntil) {
        cgm = null;
      } else {
        let value = Math.round(raw);
        const prev = readings.at(-1);
        if (prev !== undefined && prev.minute === sim.t - lead - 5) {
          const step = HISTORY_MAX_RATE * 5;
          value = Math.min(prev.sgv + step, Math.max(prev.sgv - step, value));
        }
        cgm = Math.min(HISTORY_MAX, Math.max(HISTORY_MIN, value));
        readings.push({ minute: sim.t - lead, sgv: cgm });
      }
    }
  }
  const kept = readings.filter((r) => r.minute >= 0 && r.minute < days * 1440);
  return { readings: kept, days: dayLog, stats: historyStats(kept) };
}

/** Time in ranges and the other usual CGM statistics of a run of readings. */
export function historyStats(readings: readonly HistoryReading[]): HistoryStats {
  const n = readings.length;
  if (n === 0) {
    return {
      count: 0,
      mean: 0,
      sd: 0,
      cv: 0,
      veryLow: 0,
      low: 0,
      inRange: 0,
      high: 0,
      veryHigh: 0,
      gmi: 0,
      maxRate: 0,
      min: 0,
      max: 0,
    };
  }
  let sum = 0;
  let sq = 0;
  const bands = [0, 0, 0, 0, 0];
  let maxRate = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const [i, r] of readings.entries()) {
    sum += r.sgv;
    sq += r.sgv * r.sgv;
    min = Math.min(min, r.sgv);
    max = Math.max(max, r.sgv);
    const band = r.sgv < 54 ? 0 : r.sgv < 70 ? 1 : r.sgv <= 180 ? 2 : r.sgv <= 250 ? 3 : 4;
    bands[band] = (bands[band] ?? 0) + 1;
    const prev = readings[i - 1];
    if (prev !== undefined && r.minute - prev.minute === 5) {
      maxRate = Math.max(maxRate, Math.abs(r.sgv - prev.sgv) / 5);
    }
  }
  const mean = sum / n;
  const sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
  const pct = (k: number): number => Math.round(((bands[k] ?? 0) / n) * 1000) / 10;
  const r1 = (x: number): number => Math.round(x * 10) / 10;
  return {
    count: n,
    mean: r1(mean),
    sd: r1(sd),
    cv: r1((sd / mean) * 100),
    veryLow: pct(0),
    low: pct(1),
    inRange: pct(2),
    high: pct(3),
    veryHigh: pct(4),
    gmi: r1(3.31 + 0.02392 * mean),
    maxRate: r1(maxRate),
    min,
    max,
  };
}
