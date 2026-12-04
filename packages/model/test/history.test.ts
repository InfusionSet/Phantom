import { describe, expect, it } from 'vitest';
import {
  HISTORY_MAX,
  HISTORY_MAX_RATE,
  HISTORY_MIN,
  generateHistory,
  historyStats,
} from '../src/index.js';

const SEEDS = [1, 2, 3, 4];
const runs = SEEDS.map((seed) => generateHistory({ seed, days: 28 }));

describe('the history generator', () => {
  it('gives believable statistics for a person on a pump with no loop', () => {
    for (const { stats } of runs) {
      expect(stats.mean).toBeGreaterThan(115);
      expect(stats.mean).toBeLessThan(175);
      expect(stats.inRange).toBeGreaterThan(55);
      expect(stats.inRange).toBeLessThan(90);
      expect(stats.veryLow + stats.low).toBeLessThan(8);
      expect(stats.veryLow).toBeLessThan(2);
      expect(stats.veryHigh).toBeLessThan(10);
      expect(stats.cv).toBeGreaterThan(25);
      expect(stats.cv).toBeLessThan(45);
      expect(stats.gmi).toBeGreaterThan(6);
      expect(stats.gmi).toBeLessThan(7.6);
    }
  });

  it('stays within CGM limits and possible rates of change', () => {
    for (const { readings, stats } of runs) {
      expect(stats.min).toBeGreaterThanOrEqual(HISTORY_MIN);
      expect(stats.max).toBeLessThanOrEqual(HISTORY_MAX);
      expect(stats.maxRate).toBeLessThanOrEqual(HISTORY_MAX_RATE);
      // Fast changes (over 3 mg/dL a minute) are rare.
      let fast = 0;
      for (let i = 1; i < readings.length; i++) {
        const a = readings[i - 1];
        const b = readings[i];
        if (a && b && b.minute - a.minute === 5 && Math.abs(b.sgv - a.sgv) > 15) fast++;
      }
      expect(fast / readings.length).toBeLessThan(0.02);
    }
  });

  it('gives a reading every 5 minutes inside the window, with few gaps', () => {
    for (const { readings } of runs) {
      let last = -5;
      for (const r of readings) {
        expect(r.minute % 5).toBe(0);
        expect(r.minute).toBeGreaterThan(last);
        expect(Number.isInteger(r.sgv)).toBe(true);
        last = r.minute;
      }
      expect(readings[0]?.minute).toBeLessThan(60);
      expect(last).toBeLessThan(28 * 1440);
      // Sensor warm-ups and dropouts leave gaps, but most of the 8064 readings are there.
      expect(readings.length).toBeGreaterThan(7800);
      expect(readings.length).toBeLessThanOrEqual(8064);
    }
  });

  it('has a daily routine and some days worse than others', () => {
    for (const { days } of runs) {
      expect(days).toHaveLength(28);
      for (const d of days) {
        expect(d.carbs).toBeGreaterThan(60);
        expect(d.carbs).toBeLessThan(400);
      }
      const insulin = days.reduce((s, d) => s + d.insulin, 0) / days.length;
      expect(insulin).toBeGreaterThan(8);
      expect(insulin).toBeLessThan(35);
    }
    const rough = runs.flatMap((r) => r.days).filter((d) => d.kind === 'rough').length;
    expect(rough).toBeGreaterThan(4);
    expect(rough).toBeLessThan(30);
  });

  it('is deterministic from its seed', () => {
    const again = generateHistory({ seed: 1, days: 28 });
    expect(again.readings).toEqual(runs[0]?.readings);
    expect(runs[1]?.readings).not.toEqual(runs[0]?.readings);
  });

  it('puts meals at local clock times given by the caller', () => {
    // A history starting at 06:00 local: the breakfast rise comes an hour or so in, not 7 hours.
    const morning = generateHistory({ seed: 5, days: 1, minuteOfDay: (m) => (m + 360) % 1440 });
    const midnight = generateHistory({ seed: 5, days: 1 });
    const rise = (h: typeof morning): number => {
      const r = h.readings;
      for (let i = 6; i < r.length; i++) {
        const a = r[i - 6];
        const b = r[i];
        if (a && b && b.sgv - a.sgv > 40) return b.minute;
      }
      return -1;
    };
    expect(rise(morning)).toBeLessThan(rise(midnight));
  });

  it('refuses a length outside 1 to 60 days', () => {
    expect(() => generateHistory({ seed: 1, days: 0 })).toThrow(RangeError);
    expect(() => generateHistory({ seed: 1, days: 61 })).toThrow(RangeError);
  });

  it('works out the usual CGM statistics', () => {
    const s = historyStats([
      { minute: 0, sgv: 50 },
      { minute: 5, sgv: 100 },
      { minute: 10, sgv: 200 },
      { minute: 15, sgv: 300 },
    ]);
    expect(s).toMatchObject({
      count: 4,
      veryLow: 25,
      inRange: 25,
      high: 25,
      veryHigh: 25,
      maxRate: 20,
    });
    expect(historyStats([]).count).toBe(0);
  });
});
