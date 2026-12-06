/**
 * Daily life: the ordinary things a person does in a day, planned one local day at a time. Waking
 * and going to bed, three meals and the odd snack, exercise on some days, and the messy parts: a
 * meal entered late or never, carbs counted wrong, a snack nobody entered, a stressful day, now and
 * then an illness.
 *
 * The plan for a day comes from the seed and the day's number alone (and the options), so the same
 * seed gives the same day whenever it is planned, and one day's plan does not depend on the days
 * before it. Each part of the plan (the clock, meals, snacks, exercise, the messy parts) draws from
 * its own stream, so changing how often there is exercise leaves the meals as they were.
 *
 * Pure: no clock, no files. Times are local minutes from the day's midnight; a late bedtime can be
 * past 1440 (after midnight, still part of this day).
 */
import { Rng, streamSeed } from './rng.js';
import type { MealType } from './sim.js';

/**
 * The random stream of daily life, clear of the body's (0–15), sensor events (16) and the seeded
 * history's routine and sensors (40 onward).
 */
export const LIFE_STREAM = 64;

/** Sub-streams of a day, so one part of the plan does not move another. */
const PART = { clock: 0, meals: 1, snacks: 2, exercise: 3, messy: 4, days: 5 } as const;

export type MealName = 'breakfast' | 'lunch' | 'dinner';

export interface MealOption {
  /** Local minute of the day on a weekday. */
  time: number;
  /** Typical carbs, g. 0: the person never eats this meal. */
  grams: number;
}

export interface LifeOptions {
  /** Waking and going to bed on a weekday, local minutes of the day. */
  wake: number;
  bed: number;
  /** How much later the weekend runs: waking, bed and breakfast by this, lunch and dinner by half. */
  weekendLater: number;
  breakfast: MealOption;
  lunch: MealOption;
  dinner: MealOption;
  /** A meal's time varies by up to this many minutes either way. */
  timeSpread: number;
  /** A meal's size varies by up to this fraction either way. */
  sizeSpread: number;
  /** Snacks a day, on average. */
  snacksPerDay: number;
  /** Days a week with exercise, on average. */
  exercisePerWeek: number;
  /** Chance a meal is never entered for the loop. */
  missedRate: number;
  /** Chance a meal is entered late, 10 to 45 minutes after eating. */
  lateRate: number;
  /** Chance a meal's carbs are counted badly (off by 15–40 %, more often too few). */
  misjudgeRate: number;
  /** Chance a snack is not entered. */
  hiddenSnackRate: number;
  /** Chance a day has a stressful stretch. */
  stressDayRate: number;
  /** Chance a day starts an illness of one to three days. */
  illnessRate: number;
}

export const DEFAULT_LIFE: LifeOptions = {
  wake: 7 * 60,
  bed: 23 * 60,
  weekendLater: 90,
  breakfast: { time: 7 * 60 + 30, grams: 45 },
  lunch: { time: 12 * 60 + 30, grams: 60 },
  dinner: { time: 18 * 60 + 30, grams: 75 },
  timeSpread: 30,
  sizeSpread: 0.25,
  snacksPerDay: 1,
  exercisePerWeek: 3,
  missedRate: 0.1,
  lateRate: 0.15,
  misjudgeRate: 0.3,
  hiddenSnackRate: 0.5,
  stressDayRate: 0.1,
  illnessRate: 0.02,
};

/** How a meal reaches the loop. */
export type Entry = 'on-time' | 'late' | 'never';

export type ExerciseActivity = 'walk' | 'run' | 'cycle' | 'swim' | 'gym' | 'team-sport';

interface StepBase {
  /** Unique within the day: its order in the plan. */
  id: string;
  /** Local minutes from the day's midnight. */
  minute: number;
  /** What a person would call it: "Breakfast", "Run", "Woke up". */
  label: string;
}

export interface WakeStep extends StepBase {
  kind: 'wake' | 'sleep';
}

export interface EatStep extends StepBase {
  kind: 'eat';
  meal: MealName | 'snack';
  /** What the patient really eats, g. */
  grams: number;
  type: MealType;
  entry: Entry;
  /** What the person enters for the loop, g (rounded to 5 g); absent when never entered. */
  entered?: number;
  /** Minutes after eating that the carbs are entered; 0 when on time. */
  delay?: number;
}

/** A late carb entry, for an eat step entered after the meal. */
export interface EntryStep extends StepBase {
  kind: 'entry';
  /** The eat step it belongs to. */
  meal: string;
  grams: number;
  delay: number;
}

export interface ExerciseStep extends StepBase {
  kind: 'exercise';
  activity: ExerciseActivity;
  minutes: number;
  intensity: 'moderate' | 'hard';
  severity: number;
}

export interface StressStep extends StepBase {
  kind: 'stress';
  minutes: number;
  severity: number;
}

export interface IllnessStep extends StepBase {
  kind: 'illness';
  hours: number;
  severity: number;
}

export type LifeStep = WakeStep | EatStep | EntryStep | ExerciseStep | StressStep | IllnessStep;

export interface DayPlan {
  /** The day's number: whole days from 1970-01-01 to its local date. */
  day: number;
  weekend: boolean;
  steps: LifeStep[];
}

const MEAL_LABEL: Record<MealName | 'snack', string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};

const ACTIVITIES: Record<
  ExerciseActivity,
  { label: string; minutes: [number, number]; hard: number; sev: [number, number] }
> = {
  walk: { label: 'Brisk walk', minutes: [30, 60], hard: 0, sev: [0.5, 0.8] },
  run: { label: 'Run', minutes: [25, 50], hard: 0.3, sev: [0.9, 1.2] },
  cycle: { label: 'Bike ride', minutes: [40, 90], hard: 0.2, sev: [0.8, 1.1] },
  swim: { label: 'Swim', minutes: [30, 45], hard: 0.2, sev: [0.8, 1.1] },
  gym: { label: 'Gym session', minutes: [45, 75], hard: 0.6, sev: [0.7, 1.0] },
  'team-sport': { label: 'Team sport', minutes: [60, 90], hard: 0.5, sev: [0.9, 1.2] },
};

/** Weights for picking an activity: walks and runs most often. */
const ACTIVITY_WEIGHTS: [ExerciseActivity, number][] = [
  ['walk', 3],
  ['run', 2.5],
  ['cycle', 1.5],
  ['gym', 1.5],
  ['swim', 0.8],
  ['team-sport', 0.7],
];

function between(r: Rng, lo: number, hi: number): number {
  return lo + (hi - lo) * r.uniform();
}

function spread(r: Rng, by: number): number {
  return by * (2 * r.uniform() - 1);
}

function pickWeighted<T>(r: Rng, items: [T, number][]): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let u = r.uniform() * total;
  for (const [item, w] of items) {
    u -= w;
    if (u <= 0) return item;
  }
  return (items.at(-1) as [T, number])[0];
}

/** A count with this mean: its whole part always, one more with the chance of its fraction. */
function countOf(r: Rng, mean: number): number {
  const whole = Math.floor(mean);
  return whole + (r.uniform() < mean - whole ? 1 : 0);
}

function round5(g: number): number {
  return Math.max(5, Math.round(g / 5) * 5);
}

/** The day's random generator for one part of the plan. */
function partRng(seed: number, day: number, part: number): Rng {
  const dayStream = streamSeed(streamSeed(seed, LIFE_STREAM), day);
  return new Rng(streamSeed(dayStream, part));
}

/** Whole days from 1970-01-01 to a calendar date. */
export function dayNumber(year: number, month: number, dayOfMonth: number): number {
  return Math.floor(Date.UTC(year, month - 1, dayOfMonth) / 86_400_000);
}

/** Day of the week of a day number, 0 = Sunday. */
export function weekdayOf(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

/**
 * The plan for one local day. `day` is the day's number (see `dayNumber`); Saturday and Sunday
 * are the weekend.
 */
export function planDay(seed: number, day: number, opts: LifeOptions = DEFAULT_LIFE): DayPlan {
  const wd = weekdayOf(day);
  const weekend = wd === 0 || wd === 6;
  const later = weekend ? opts.weekendLater : 0;

  // The clock of the day: waking and bed.
  const clock = partRng(seed, day, PART.clock);
  const wake = Math.round(opts.wake + later + spread(clock, 20));
  const bed = Math.max(wake + 12 * 60, Math.round(opts.bed + later + spread(clock, 30)));

  // Meals: when, how big, how fast they digest.
  const mr = partRng(seed, day, PART.meals);
  const meals: EatStep[] = [];
  const meal = (name: MealName, shift: number, types: [MealType, number][], skip: number): void => {
    const o = opts[name];
    // Draw every number whether or not the meal happens, so a skipped meal moves nothing else.
    const time = o.time + shift + spread(mr, opts.timeSpread);
    const size = 1 + spread(mr, opts.sizeSpread);
    const type = pickWeighted(mr, types);
    const skipped = mr.uniform() < skip;
    if (o.grams <= 0 || skipped) return;
    meals.push({
      id: '',
      kind: 'eat',
      meal: name,
      label: MEAL_LABEL[name],
      minute: Math.round(time),
      grams: Math.max(5, Math.round(o.grams * size * (weekend && name === 'dinner' ? 1.15 : 1))),
      type,
      entry: 'on-time',
    });
  };
  meal(
    'breakfast',
    later,
    [
      ['fast', 4],
      ['mixed', 6],
    ],
    weekend ? 0.2 : 0.1,
  );
  meal(
    'lunch',
    later / 2,
    [
      ['mixed', 8],
      ['slow', 2],
    ],
    0.05,
  );
  meal(
    'dinner',
    later / 2,
    weekend
      ? [
          ['mixed', 5],
          ['slow', 2],
          ['high-fat', 3],
        ]
      : [
          ['mixed', 7],
          ['slow', 2],
          ['high-fat', 1],
        ],
    0,
  );
  // Breakfast comes after waking, dinner well before bed.
  for (const m of meals) {
    if (m.meal === 'breakfast') m.minute = Math.max(m.minute, wake + 15);
    if (m.meal === 'dinner') m.minute = Math.min(m.minute, bed - 90);
  }

  // Exercise, some days: what, when and how long. Meals near it move after it.
  const er = partRng(seed, day, PART.exercise);
  const exercises: ExerciseStep[] = [];
  const exerciseToday = er.uniform() < Math.min(1, opts.exercisePerWeek / 7);
  const activity = pickWeighted(er, ACTIVITY_WEIGHTS);
  const a = ACTIVITIES[activity];
  const minutes = Math.round(between(er, a.minutes[0], a.minutes[1]) / 5) * 5;
  const hard = er.uniform() < a.hard;
  const severity = Math.round(between(er, a.sev[0], a.sev[1]) * 100) / 100;
  const slotU = er.uniform();
  const slot = weekend
    ? slotU < 0.3
      ? 'morning'
      : slotU < 0.75
        ? 'late-morning'
        : 'evening'
    : slotU < 0.35
      ? 'morning'
      : 'evening';
  const startU = er.uniform();
  if (exerciseToday) {
    const start = Math.round(
      slot === 'morning'
        ? wake + 20 + 40 * startU
        : slot === 'late-morning'
          ? 600 + 90 * startU
          : 17 * 60 + 30 + 60 * startU,
    );
    exercises.push({
      id: '',
      kind: 'exercise',
      activity,
      label: a.label,
      minute: start,
      minutes,
      intensity: hard ? 'hard' : 'moderate',
      severity,
    });
    // Nobody eats in the middle of a run: a meal that would clash comes 30 minutes after it.
    const end = start + minutes;
    for (const m of meals) {
      if (m.minute > start - 30 && m.minute < end + 30) m.minute = end + 30;
    }
  }

  // Snacks, at waking times away from meals.
  const sr = partRng(seed, day, PART.snacks);
  const snacks: EatStep[] = [];
  const n = countOf(sr, opts.snacksPerDay);
  for (let i = 0; i < n; i++) {
    let at = Math.round(between(sr, wake + 60, bed - 60));
    // Keep an hour from every meal and out of exercise: move forward in steps until clear.
    for (let tries = 0; tries < 12; tries++) {
      const clash =
        [...meals, ...snacks].some((m) => Math.abs(m.minute - at) < 60) ||
        exercises.some((e) => at > e.minute - 15 && at < e.minute + e.minutes + 15);
      if (!clash) break;
      at += 45;
    }
    const grams = Math.round(between(sr, 10, 25));
    const hidden = sr.uniform() < opts.hiddenSnackRate;
    if (at >= bed - 30) continue;
    snacks.push({
      id: '',
      kind: 'eat',
      meal: 'snack',
      label: MEAL_LABEL.snack,
      minute: at,
      grams,
      type: 'fast',
      entry: hidden ? 'never' : 'on-time',
    });
  }

  // The messy parts of entering meals: late, never, or counted wrong.
  const xr = partRng(seed, day, PART.messy);
  const entries: EntryStep[] = [];
  for (const m of meals) {
    const u = xr.uniform();
    const delay = Math.round(between(xr, 10, 45));
    const misjudged = xr.uniform() < opts.misjudgeRate;
    const under = xr.uniform() < 0.65;
    const factor = misjudged ? (under ? between(xr, 0.6, 0.85) : between(xr, 1.15, 1.4)) : 1;
    m.entry =
      u < opts.missedRate ? 'never' : u < opts.missedRate + opts.lateRate ? 'late' : 'on-time';
    if (m.entry === 'never') continue;
    m.entered = round5(m.grams * factor);
    m.delay = m.entry === 'late' ? delay : 0;
  }
  for (const s of snacks) if (s.entry === 'on-time') s.entered = round5(s.grams);

  // A stressful stretch, or the start of an illness, some days.
  const dr = partRng(seed, day, PART.days);
  const others: (StressStep | IllnessStep)[] = [];
  const stressU = dr.uniform();
  const stressAt = weekend ? between(dr, wake + 120, bed - 240) : between(dr, 9 * 60, 16 * 60);
  const stressMinutes = Math.round(between(dr, 60, 180) / 5) * 5;
  const stressSev = Math.round(between(dr, 0.7, 1.4) * 100) / 100;
  if (stressU < opts.stressDayRate) {
    others.push({
      id: '',
      kind: 'stress',
      label: 'Stressful stretch',
      minute: Math.round(stressAt),
      minutes: stressMinutes,
      severity: stressSev,
    });
  }
  const illU = dr.uniform();
  const illHours = Math.round(between(dr, 24, 72));
  const illSev = Math.round(between(dr, 0.6, 1.2) * 100) / 100;
  if (illU < opts.illnessRate) {
    others.push({
      id: '',
      kind: 'illness',
      label: 'Coming down with something',
      minute: wake,
      hours: illHours,
      severity: illSev,
    });
  }

  const steps: LifeStep[] = [
    { id: '', kind: 'wake', label: 'Woke up', minute: wake },
    ...meals,
    ...snacks,
    ...exercises,
    ...others,
    { id: '', kind: 'sleep', label: 'Went to bed', minute: bed },
  ];
  // Every step gets its id in time order (a stable sort keeps ties in the order above); a late
  // carb entry follows, numbered after them and pointing at its meal.
  const byTime = (x: LifeStep, y: LifeStep): number => x.minute - y.minute;
  steps.sort(byTime);
  steps.forEach((s, i) => (s.id = `${day}-${i + 1}`));
  let next = steps.length;
  for (const m of steps) {
    if (m.kind !== 'eat' || m.entry !== 'late' || m.entered === undefined) continue;
    const delay = m.delay ?? 0;
    entries.push({
      id: `${day}-${++next}`,
      kind: 'entry',
      meal: m.id,
      label: `${m.label} entered`,
      minute: m.minute + delay,
      grams: m.entered,
      delay,
    });
  }
  return { day, weekend, steps: [...steps, ...entries].sort(byTime) };
}
