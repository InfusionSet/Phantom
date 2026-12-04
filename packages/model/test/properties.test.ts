/**
 * Properties the spec asks for beyond the golden vectors (§9.1), and the parts Phantom adds
 * to the reference: events by hand with ids and cancel, snapshots, sensor faults.
 */
import { describe, expect, it } from 'vitest';
import {
  MMOL_PER_G,
  Sensor,
  SensorFaults,
  Sim,
  Variability,
  openLoopDays,
  referenceAdult,
  run,
  type LogEntry,
} from '@phantom/model';

const p = referenceAdult();

describe('deterministic mode properties', () => {
  it('basal alone stays flat', () => {
    const out = run(p, 0.8, 24 * 60);
    for (const r of out) expect(Math.abs(r.g - 100)).toBeLessThan(1e-6);
  });

  it('carbs absorbed equal carbs eaten times bioavailability', () => {
    for (const mealType of ['glucose', 'mixed', 'high-fat'] as const) {
      const sim = new Sim(p, 0.8);
      sim.meal(50, mealType);
      let absorbedG = 0;
      for (let m = 0; m < 24 * 60; m++) {
        sim.step();
        absorbedG += sim.carbAbsorption; // RK4's last stage: close to, not exactly, the minute's mean
      }
      expect(Math.abs(absorbedG / (50 * p.ag) - 1)).toBeLessThan(0.005);
      expect(sim.carbsInGut).toBeLessThan(0.01);
    }
  });

  it('no state goes negative, even with no insulin and a huge bolus', () => {
    for (const opts of [
      { basal: 0, bolus: 0 },
      { basal: 0.8, bolus: 25 },
    ]) {
      const sim = new Sim(p, opts.basal);
      sim.bolus(opts.bolus);
      sim.meal(20, 'fast');
      for (let m = 0; m < 12 * 60; m++) {
        sim.step();
        for (const v of sim.y) expect(v).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('more insulin never gives higher glucose', () => {
    const doses = [0, 0.5, 1, 2, 4];
    const runs = doses.map((u) =>
      run(p, 0.8, 480, {
        g0: 180,
        events: [
          { t: 0, kind: 'meal', grams: 30 },
          { t: 0, kind: 'bolus', units: u },
        ],
      }),
    );
    for (let i = 1; i < runs.length; i++) {
      const lower = runs[i] ?? [];
      const higher = runs[i - 1] ?? [];
      for (let m = 0; m <= 480; m++) {
        expect(lower[m]?.g ?? 0).toBeLessThanOrEqual((higher[m]?.g ?? 0) + 1e-9);
      }
    }
  });

  it('keeps a long run small: spent meal channels are dropped', () => {
    const sim = new Sim(p, 0.8);
    for (let d = 0; d < 5; d++) {
      for (const g of [40, 60, 50]) {
        sim.meal(g, 'mixed');
        for (let m = 0; m < 480; m++) sim.step();
      }
    }
    expect(sim.channels.length).toBeLessThan(4);
    expect(sim.y.length).toBe(9 + 2 * sim.channels.length);
  });
});

describe('variability', () => {
  it('changing one source leaves every other source’s draws unchanged', () => {
    const base = openLoopDays(p, 0.8, 50, 10, { seed: 3, days: 3, level: 'realistic' });
    const quiet = openLoopDays(p, 0.8, 50, 10, {
      seed: 3,
      days: 3,
      level: 'realistic',
      sources: { stress_rate: 0, snack_grams: [2, 2] },
    });
    const pick = (log: LogEntry[], kind: string): [number, number, number][] =>
      log.filter((e) => e.kind === kind).map((e) => [e.t, e.amount, e.sev]);
    expect(pick(quiet.variability.log, 'stress')).toEqual([]);
    for (const kind of ['liver', 'illness', 'activity', 'exercise', 'weak_site', 'missed_meal']) {
      expect(pick(quiet.variability.log, kind)).toEqual(pick(base.variability.log, kind));
    }
    // snack times are the same; only their size changed
    const snacks = (log: LogEntry[]): number[] => pick(log, 'snack').map(([t]) => t);
    expect(snacks(quiet.variability.log)).toEqual(snacks(base.variability.log));
    expect(quiet.variability.pattern).toBe(base.variability.pattern);
  });

  it('at level off the patient is exactly its settings', () => {
    const out = openLoopDays(p, 0.8, 50, 10, { seed: 9, days: 2, level: 'off', meals: false });
    expect(out.variability.log).toEqual([]);
    for (const g of out.g) expect(Math.abs(g - 100)).toBeLessThan(1e-6);
  });

  it('starts a disturbance by hand with an id, and cancel ends it early', () => {
    const sim = new Sim(p, 0.8);
    const v = new Variability(1, { level: 'off' });
    const e = v.start('stress', sim, { minutes: 120, sev: 1 });
    expect(e).toMatchObject({ kind: 'stress', amount: 120, sev: 1, source: 'hand' });
    for (let m = 0; m < 30; m++) {
      v.tick(sim);
      sim.step();
    }
    expect(v.active.map((a) => a.id)).toEqual([e.id]);
    expect(v.cancel(e.id, sim.t)).toBe(true);
    for (let m = 0; m < 25; m++) {
      v.tick(sim);
      sim.step();
    }
    expect(v.active).toEqual([]);
    expect(v.cancel('nope', sim.t)).toBe(false);
  });

  it('draws a hand disturbance’s size from its own stream when none is given', () => {
    const sim = new Sim(p, 0.8);
    const v = new Variability(5, { level: 'realistic' });
    const e = v.start('illness', sim);
    expect(e.amount).toBeGreaterThanOrEqual(720);
    expect(e.amount).toBeLessThan(4320);
    expect(Number.isInteger(e.amount)).toBe(true);
    expect(e.sev).toBeGreaterThanOrEqual(0.6);
    expect(e.sev).toBeLessThan(1.4);
  });

  it('hand-only events move glucose the way they should', () => {
    const at4h = (setup: (v: Variability, sim: Sim) => void): number => {
      const sim = new Sim(p, 0.8);
      const v = new Variability(1, { level: 'off' });
      setup(v, sim);
      for (let m = 0; m < 240; m++) {
        v.tick(sim);
        sim.step();
      }
      return sim.g;
    };
    const flat = at4h(() => undefined);
    expect(
      at4h((v, s) => v.startHand('sensitivity', s, { factor: 0.6, minutes: 300 })),
    ).toBeGreaterThan(flat + 10);
    expect(
      at4h((v, s) => v.startHand('sensitivity', s, { factor: 1.5, minutes: 300 })),
    ).toBeLessThan(flat - 10);
    expect(at4h((v, s) => v.startHand('egp', s, { factor: 1.5, minutes: 300 }))).toBeGreaterThan(
      flat + 10,
    );
    expect(
      at4h((v, s) => v.startHand('cycle', s, { factor: 0.9, minutes: 7 * 1440 })),
    ).toBeGreaterThan(flat);
    expect(
      at4h((v, s) => v.startHand('site_failure', s, { factor: 0, minutes: 600, ramp: 30 })),
    ).toBeGreaterThan(flat + 20);
    expect(
      at4h((v, s) => v.start('exercise', s, { minutes: 45, sev: 1, intensity: 'hard' })),
    ).toBeGreaterThan(at4h((v, s) => v.start('exercise', s, { minutes: 45, sev: 1 })));
  });

  it('a site change sets the absorption multiplier; tonight’s dawn can be set', () => {
    const sim = new Sim(p, 0.8);
    const v = new Variability(1, { level: 'off' });
    v.startHand('site_change', sim, { factor: 1.4 });
    v.tick(sim);
    expect(sim.tmaxMult).toBe(1.4);
    v.startHand('dawn', sim, { factor: 0.3 });
    expect(v.dawn).toBe(0.3);
  });

  it('resumes exactly from a snapshot, random streams included', () => {
    const straight = (): number[] => {
      const sim = new Sim(p, 0.8);
      const v = new Variability(11, { level: 'high' });
      const g: number[] = [];
      for (let m = 0; m < 2 * 1440; m++) {
        if (m === 500) sim.meal(40, 'mixed', ...v.mealFactors());
        v.tick(sim);
        sim.step();
        g.push(sim.g);
      }
      return g;
    };
    const resumed = (): number[] => {
      let sim = new Sim(p, 0.8);
      let v = new Variability(11, { level: 'high' });
      const g: number[] = [];
      for (let m = 0; m < 2 * 1440; m++) {
        if (m === 700) {
          sim = Sim.restore(
            JSON.parse(JSON.stringify(sim.snapshot())) as ReturnType<Sim['snapshot']>,
          );
          v = Variability.restore(
            JSON.parse(JSON.stringify(v.snapshot())) as ReturnType<Variability['snapshot']>,
          );
        }
        if (m === 500) sim.meal(40, 'mixed', ...v.mealFactors());
        v.tick(sim);
        sim.step();
        g.push(sim.g);
      }
      return g;
    };
    expect(resumed()).toEqual(straight());
  });

  it('configure changes strength without re-drawing the walks', () => {
    const v = new Variability(4, { level: 'realistic' });
    const before = [v.uFast, v.uSlow, v.pattern];
    v.configure({ drift: 2, chaos: 0 });
    expect([v.uFast, v.uSlow, v.pattern]).toEqual(before);
    expect(v.drift).toBe(2);
    expect(v.table.stress.rate).toBe(0);
    v.configure({ level: 'low' });
    expect([v.drift, v.chaos]).toEqual([0.5, 0.5]);
  });
});

describe('sensor faults', () => {
  it('a compression shows as a false low and a dropout as a gap', () => {
    const f = new SensorFaults(1, { chaos: 0 });
    f.start('compression', 100, { minutes: 45, magnitude: 24 });
    f.start('dropout', 200, { minutes: 20 });
    const at = (t: number): number | null => {
      f.tick(t);
      return f.apply(t, 120);
    };
    expect(at(95)).toBe(120);
    expect(at(120)).toBe(96);
    expect(at(150)).toBe(120);
    expect(at(205)).toBeNull();
    expect(at(220)).toBe(120);
  });

  it('draws its own events from stream 16, leaving the sensor noise alone', () => {
    const f = new SensorFaults(2, { chaos: 2 });
    for (let t = 0; t < 30 * 1440; t++) f.tick(t);
    const kinds = new Set(f.log.map((e) => e.kind));
    expect(kinds).toEqual(new Set(['compression', 'dropout']));
    for (const e of f.log.filter((x) => x.kind === 'compression'))
      expect(e.start % 1440).toBeLessThan(360);
    const a = new Sensor(2);
    const b = new Sensor(2);
    expect([a.read(100), a.read(110)]).toEqual([b.read(100), b.read(110)]);
  });

  it('limits readings to 39–401', () => {
    const s = new Sensor(1, { sd: 0, gainSd: 0, offsetSd: 0 });
    expect(s.read(20)).toBe(39);
    expect(s.read(600)).toBe(401);
    expect(s.read(123.5)).toBe(124);
    expect(s.read(124.5)).toBe(124);
  });
});

describe('units of the gut', () => {
  it('reports queued carbs before they enter', () => {
    const sim = new Sim(p, 0.8);
    sim.meal(60, 'high-fat');
    expect(sim.carbsInGut).toBeCloseTo(60, 9);
    expect(MMOL_PER_G).toBeCloseTo(5.5506, 4);
  });
});
