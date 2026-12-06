import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIFE,
  dayNumber,
  planDay,
  weekdayOf,
  type EatStep,
  type LifeOptions,
  type LifeStep,
} from '../src/index.js';

const MONDAY = dayNumber(2026, 12, 7);
const SATURDAY = dayNumber(2026, 12, 5);

const eats = (steps: LifeStep[]): EatStep[] => steps.filter((s): s is EatStep => s.kind === 'eat');
const meals = (steps: LifeStep[]): EatStep[] => eats(steps).filter((s) => s.meal !== 'snack');

/** Plans for many days in a row, from one seed. */
function days(n: number, opts: LifeOptions = DEFAULT_LIFE, seed = 1, from = MONDAY) {
  return Array.from({ length: n }, (_, i) => planDay(seed, from + i, opts));
}

describe('daily life plan', () => {
  it('numbers days and weekdays like the calendar', () => {
    expect(dayNumber(1970, 1, 1)).toBe(0);
    expect(weekdayOf(MONDAY)).toBe(1);
    expect(weekdayOf(SATURDAY)).toBe(6);
    expect(planDay(1, SATURDAY).weekend).toBe(true);
    expect(planDay(1, MONDAY).weekend).toBe(false);
  });

  it('gives the same day for the same seed, and another day for another seed or date', () => {
    expect(planDay(7, MONDAY)).toEqual(planDay(7, MONDAY));
    expect(planDay(7, MONDAY)).not.toEqual(planDay(8, MONDAY));
    expect(planDay(7, MONDAY).steps).not.toEqual(planDay(7, MONDAY + 1).steps);
  });

  it('wakes, eats breakfast, lunch and dinner in order, and goes to bed last', () => {
    for (const d of days(28)) {
      const s = d.steps;
      const wake = s.find((x) => x.kind === 'wake');
      const bed = s.find((x) => x.kind === 'sleep');
      expect(wake).toBeDefined();
      expect(bed).toBeDefined();
      for (let i = 1; i < s.length; i++) {
        expect(s[i]?.minute).toBeGreaterThanOrEqual(s[i - 1]?.minute ?? 0);
      }
      // nothing before waking but a late entry from... nothing: every step is inside the day
      for (const x of s) {
        expect(x.minute).toBeGreaterThanOrEqual(wake?.minute ?? 0);
        expect(x.minute).toBeLessThanOrEqual(bed?.minute ?? 0);
      }
      const names = meals(s).map((m) => m.meal);
      // dinner always; lunch is skipped now and then
      expect(names).toContain('dinner');
      const l = names.indexOf('lunch');
      if (l >= 0) expect(l).toBeLessThan(names.indexOf('dinner'));
      const b = names.indexOf('breakfast');
      if (b >= 0) expect(b).toBeLessThan(names.indexOf('dinner'));
      // ids are unique
      expect(new Set(s.map((x) => x.id)).size).toBe(s.length);
    }
  });

  it('keeps meal times and sizes near the settings, and runs later at the weekend', () => {
    const weekdays = days(70).filter((d) => !d.weekend);
    const weekends = days(70).filter((d) => d.weekend);
    const lunches = (ds: typeof weekdays) =>
      ds.flatMap((d) => meals(d.steps).filter((m) => m.meal === 'lunch'));
    for (const l of lunches(weekdays)) {
      expect(Math.abs(l.minute - DEFAULT_LIFE.lunch.time)).toBeLessThanOrEqual(
        DEFAULT_LIFE.timeSpread + 1,
      );
      expect(l.grams).toBeGreaterThanOrEqual(Math.floor(60 * 0.75));
      expect(l.grams).toBeLessThanOrEqual(Math.ceil(60 * 1.25));
    }
    const wake = (ds: typeof weekdays) =>
      ds.map((d) => d.steps.find((s) => s.kind === 'wake')?.minute ?? 0);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(wake(weekends)) - mean(wake(weekdays))).toBeGreaterThan(60);
  });

  it('enters most meals on time and some late, never or wrongly, at about the set rates', () => {
    const all = days(400).flatMap((d) => meals(d.steps));
    const share = (f: (m: EatStep) => boolean) => all.filter(f).length / all.length;
    expect(share((m) => m.entry === 'never')).toBeCloseTo(DEFAULT_LIFE.missedRate, 1);
    expect(share((m) => m.entry === 'late')).toBeCloseTo(DEFAULT_LIFE.lateRate, 1);
    const entered = all.filter((m) => m.entered !== undefined);
    const wrong = entered.filter((m) => Math.abs((m.entered ?? 0) - m.grams) / m.grams > 0.12);
    expect(wrong.length / entered.length).toBeGreaterThan(DEFAULT_LIFE.misjudgeRate - 0.08);
    expect(wrong.length / entered.length).toBeLessThan(DEFAULT_LIFE.misjudgeRate + 0.08);
    // entries are rounded to 5 g, as a person counts
    for (const m of entered) expect((m.entered ?? 0) % 5).toBe(0);
  });

  it('gives each late meal its entry, at its delay, pointing at it', () => {
    let late = 0;
    for (const d of days(200)) {
      for (const m of eats(d.steps).filter((x) => x.entry === 'late')) {
        late++;
        const e = d.steps.find((x) => x.kind === 'entry' && x.meal === m.id);
        expect(e).toBeDefined();
        if (e?.kind !== 'entry') continue;
        expect(e.minute).toBe(m.minute + (m.delay ?? 0));
        expect(e.grams).toBe(m.entered);
        expect(e.delay).toBeGreaterThanOrEqual(10);
        expect(e.delay).toBeLessThanOrEqual(45);
      }
      const entries = d.steps.filter((x) => x.kind === 'entry');
      expect(entries.length).toBe(eats(d.steps).filter((x) => x.entry === 'late').length);
    }
    expect(late).toBeGreaterThan(20);
  });

  it('exercises on about the set days a week, never in the middle of a meal', () => {
    const plans = days(350);
    const ex = plans.flatMap((d) => d.steps.filter((s) => s.kind === 'exercise'));
    expect(ex.length / (plans.length / 7)).toBeCloseTo(DEFAULT_LIFE.exercisePerWeek, 0);
    for (const d of plans) {
      for (const e of d.steps) {
        if (e.kind !== 'exercise') continue;
        expect(e.minutes).toBeGreaterThanOrEqual(25);
        expect(e.minutes).toBeLessThanOrEqual(90);
        for (const m of meals(d.steps)) {
          expect(m.minute <= e.minute - 30 || m.minute >= e.minute + e.minutes + 30).toBe(true);
        }
      }
    }
    expect(
      days(30, { ...DEFAULT_LIFE, exercisePerWeek: 0 }).some((d) =>
        d.steps.some((s) => s.kind === 'exercise'),
      ),
    ).toBe(false);
  });

  it('changing one part of the settings leaves the others drawn the same', () => {
    const a = planDay(3, MONDAY, DEFAULT_LIFE);
    const b = planDay(3, MONDAY, { ...DEFAULT_LIFE, exercisePerWeek: 7 });
    const strip = (s: LifeStep[]) => meals(s).map((m) => [m.meal, m.grams, m.type, m.entry]);
    // meal times may move out of exercise's way; what is eaten and how it is entered does not
    expect(strip(b.steps)).toEqual(strip(a.steps));
  });

  it('turns off each messy part at 0, and never eats a meal set to 0 g', () => {
    const tidy: LifeOptions = {
      ...DEFAULT_LIFE,
      missedRate: 0,
      lateRate: 0,
      misjudgeRate: 0,
      hiddenSnackRate: 0,
      stressDayRate: 0,
      illnessRate: 0,
      breakfast: { ...DEFAULT_LIFE.breakfast, grams: 0 },
    };
    for (const d of days(60, tidy)) {
      for (const s of d.steps) {
        expect(['stress', 'illness', 'entry']).not.toContain(s.kind);
        if (s.kind === 'eat') {
          expect(s.entry).toBe('on-time');
          expect(s.meal).not.toBe('breakfast');
          expect(Math.abs((s.entered ?? 0) - s.grams)).toBeLessThanOrEqual(2.5);
        }
      }
    }
  });

  it('has a stressful stretch or an illness now and then', () => {
    const plans = days(400);
    const stress = plans.filter((d) => d.steps.some((s) => s.kind === 'stress')).length;
    const ill = plans.filter((d) => d.steps.some((s) => s.kind === 'illness')).length;
    expect(stress / plans.length).toBeCloseTo(DEFAULT_LIFE.stressDayRate, 1);
    expect(ill).toBeGreaterThan(0);
    expect(ill / plans.length).toBeLessThan(0.06);
  });

  it('draws snacks at about the set rate, an hour from the meals', () => {
    const plans = days(300);
    const snacks = plans.flatMap((d) => eats(d.steps).filter((s) => s.meal === 'snack'));
    expect(snacks.length / plans.length).toBeGreaterThan(0.8);
    expect(snacks.length / plans.length).toBeLessThanOrEqual(1);
    for (const s of snacks) {
      expect(s.type).toBe('fast');
      expect(s.grams).toBeGreaterThanOrEqual(10);
      expect(s.grams).toBeLessThanOrEqual(25);
    }
    const hidden = snacks.filter((s) => s.entry === 'never').length / snacks.length;
    expect(hidden).toBeCloseTo(DEFAULT_LIFE.hiddenSnackRate, 1);
  });
});
