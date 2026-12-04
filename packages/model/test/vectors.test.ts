/**
 * The golden vectors: numbers produced by the research model the spec was written with
 * (a Python reference implementation, not part of Phantom), kept here as data. Tolerances are
 * the spec's (§9.1): 0.5 mg/dL for glucose, exact for the random streams and sensor readings.
 * In practice the two agree to far less than that; the bounds below say how far.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CURVES,
  INSULINS,
  MGDL_PER_MMOLL,
  PRESETS,
  PATTERN_CLASSES,
  Rng,
  STREAMS,
  Sensor,
  Sim,
  Variability,
  clearance,
  correctionTest,
  dailyPattern,
  fit,
  fitKs,
  hex64,
  isCurveName,
  isDisturbanceKind,
  makePatient,
  mealTest,
  openLoopDays,
  referenceAdult,
  run,
  steadyState,
  streamSeed,
  type CurveName,
  type Level,
  type PatternClass,
  type RunOptions,
} from '@phantom/model';

function load<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`./vectors/${name}`, import.meta.url), 'utf8')) as T;
}

/** Largest absolute difference between two series of the same length. */
function maxDiff(a: readonly number[], b: readonly number[]): number {
  expect(a.length).toBe(b.length);
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs((a[i] ?? NaN) - (b[i] ?? NaN)));
  return m;
}

function every5th<T>(xs: readonly T[], from = 4): T[] {
  return xs.filter((_, i) => i >= from && (i - from) % 5 === 0);
}

const TOL = 0.5; // mg/dL, spec §9.1

describe('random generator', () => {
  const v = load<{
    u64_seed1: string[];
    uniform_seed1: number[];
    normal_seed7: number[];
    stream_seeds: Record<string, string[]>;
    streams: string[];
  }>('rng.json');

  it('matches the reference exactly', () => {
    let r = new Rng(1);
    expect(v.u64_seed1.map(() => hex64(r.u64()))).toEqual(v.u64_seed1);
    r = new Rng(1);
    expect(v.uniform_seed1.map(() => r.uniform())).toEqual(v.uniform_seed1);
    r = new Rng(7);
    const normals = v.normal_seed7.map(() => r.normal());
    expect(maxDiff(normals, v.normal_seed7)).toBeLessThan(1e-14);
  });

  it('names the streams in the same order and seeds them the same way', () => {
    expect([...STREAMS]).toEqual(v.streams);
    for (const [seed, seeds] of Object.entries(v.stream_seeds)) {
      expect(seeds.map((_, k) => hex64(streamSeed(BigInt(seed), k)))).toEqual(seeds);
    }
  });
});

interface Series {
  g: number[];
  c: number[];
}

describe('deterministic test mode (spec §9.2)', () => {
  const v = load<{
    patient: { weight: number; egp0: number; vg: number; ks: number };
    achieved: { isf: number; cr: number };
    steady: { basal_insulin: number; zero_insulin_plateau: number };
    published_ks: number;
    runs: Record<string, Series>;
    sensor_day: {
      c: number[];
      sensors: Record<string, { gain: number; offset: number; readings: number[] }>;
    };
  }>('deterministic.json');
  const p = referenceAdult();
  const basal = 0.8;

  it('pins the reference adult', () => {
    expect(p.weight).toBe(v.patient.weight);
    expect(p.egp0).toBe(v.patient.egp0);
    expect(p.vg).toBe(v.patient.vg);
    expect(p.ks).toBeCloseTo(v.patient.ks, 12);
    expect((basal * 1000) / 60 / clearance(p)).toBeCloseTo(v.steady.basal_insulin, 10);
    expect((steadyState(p, 0) ?? 0) * MGDL_PER_MMOLL).toBeCloseTo(v.steady.zero_insulin_plateau, 8);
    expect(fitKs(makePatient({ weight: 70 }), basal).ks).toBeCloseTo(v.published_ks, 12);
  });

  it('reaches ISF 50 and CR 10 in the clinical tests', () => {
    expect(correctionTest(p, basal)).toBeCloseTo(v.achieved.isf, 6);
    expect(mealTest(p, basal)).toBeCloseTo(v.achieved.cr, 6);
  });

  const exercise = (sim: Sim): void => {
    if (sim.t >= 30 && sim.t < 75) {
      sim.fEx = 0.012;
      sim.mS = 1.0 + (0.5 * (sim.t - 30)) / 45;
    } else if (sim.t >= 75) {
      sim.fEx = 0.0;
      sim.mS = 1.0 + 0.5 * Math.exp(-(sim.t - 75) / 360.0);
    }
  };
  const dawn = (sim: Sim): void => {
    sim.mS =
      sim.t >= 120 && sim.t <= 420
        ? 1.0 - 0.25 * 0.5 * (1 - Math.cos((2 * Math.PI * (sim.t - 120)) / 300))
        : 1.0;
  };
  const meal30bolus3: RunOptions['events'] = [
    { t: 0, kind: 'meal', grams: 30 },
    { t: 0, kind: 'bolus', units: 3 },
  ];
  const cases: [string, () => ReturnType<typeof run>][] = [
    ['V1', () => run(p, basal, 480)],
    ['V2', () => run(p, basal, 480, { g0: 180 })],
    ['V3', () => run(p, basal, 480, { events: [{ t: 0, kind: 'bolus', units: 1 }], g0: 150 })],
    ['V4', () => run(p, basal, 480, { events: [{ t: 0, kind: 'bolus', units: 1.6 }], g0: 180 })],
    ['V5', () => run(p, basal, 480, { events: [{ t: 0, kind: 'meal', grams: 30 }] })],
    ['V6', () => run(p, basal, 480, { events: meal30bolus3 })],
    [
      'V7',
      () =>
        run(p, basal, 480, {
          events: [
            { t: 0, kind: 'meal', grams: 60, mealType: 'high-fat' },
            { t: 0, kind: 'bolus', units: 6 },
          ],
        }),
    ],
    ['V8', () => run(p, basal, 480, { basalChanges: [[0, 0]] })],
    [
      'V9',
      () =>
        run(p, basal, 480, {
          basalChanges: [
            [0, 0],
            [60, basal],
          ],
        }),
    ],
    ['V10', () => run(p, basal, 480, { basalChanges: [[0, 2 * basal]] })],
    ['V10b', () => run({ ...p, crGain: 2 }, basal, 480, { basalChanges: [[0, 2 * basal]] })],
    [
      'V11',
      () =>
        run(p, basal, 480, {
          events: [{ t: 0, kind: 'meal', grams: 15, mealType: 'glucose' }],
          g0: 60,
        }),
    ],
    ['V12', () => run(p, basal, 480, { g0: 140, hook: exercise })],
    ['V13', () => run(p, basal, 480, { hook: dawn })],
    ['V14', () => run(p, basal, 480, { events: meal30bolus3, core: 'mirror', isf: 50, cr: 10 })],
    ...(['exp-rapid', 'exp-ultra-rapid', 'bilinear-3h'] as CurveName[]).map(
      (name): [string, () => ReturnType<typeof run>] => [
        `V15-${name}`,
        () =>
          run({ ...p, insulin: name }, basal, 480, {
            events: [{ t: 0, kind: 'bolus', units: 1 }],
            g0: 150,
            core: 'mirror',
            isf: 50,
          }),
      ],
    ),
    ...(['faster-aspart', 'ultra-rapid-lispro'] as const).map(
      (name): [string, () => ReturnType<typeof run>] => [
        `V16-${name}`,
        () =>
          run({ ...p, tmaxI: INSULINS[name] }, basal, 480, {
            events: [{ t: 0, kind: 'bolus', units: 1 }],
            g0: 150,
          }),
      ],
    ),
  ];

  it('covers every run in the vectors', () => {
    expect(cases.map(([n]) => n).sort()).toEqual(Object.keys(v.runs).sort());
  });

  for (const [name, make] of cases) {
    it(`${name} matches minute by minute`, () => {
      const out = make();
      const ref = v.runs[name] as Series;
      expect(
        maxDiff(
          out.map((r) => r.g),
          ref.g,
        ),
      ).toBeLessThan(1e-4);
      expect(
        maxDiff(
          out.map((r) => r.c),
          ref.c,
        ),
      ).toBeLessThan(1e-4);
    });
  }

  it('the sensor reads the reference day exactly (V17)', () => {
    const day = run(p, basal, 1440, {
      events: [
        { t: 60, kind: 'meal', grams: 40 },
        { t: 60, kind: 'bolus', units: 4 },
        { t: 360, kind: 'meal', grams: 60 },
        { t: 360, kind: 'bolus', units: 6 },
        { t: 720, kind: 'meal', grams: 50 },
        { t: 720, kind: 'bolus', units: 5 },
      ],
    });
    const c: number[] = [];
    for (let m = 5; m <= 1440; m += 5) c.push(day[m]?.c ?? NaN);
    expect(maxDiff(c, v.sensor_day.c)).toBeLessThan(1e-4);
    for (const [seed, ref] of Object.entries(v.sensor_day.sensors)) {
      const s = new Sensor(Number(seed));
      expect(s.gain).toBeCloseTo(ref.gain, 12);
      expect(s.offset).toBeCloseTo(ref.offset, 10);
      // read the reference's own interstitial values, so a rounding edge cannot differ
      expect(v.sensor_day.c.map((x) => s.read(x))).toEqual(ref.readings);
    }
  });
});

describe('loop curves', () => {
  const v = load<Record<string, { t: number[]; act: number[]; iob: number[] }>>('curves.json');
  it('match the reference', () => {
    expect(Object.keys(CURVES).sort()).toEqual(Object.keys(v).sort());
    for (const [name, ref] of Object.entries(v)) {
      if (!isCurveName(name)) throw new Error(name);
      const fn = CURVES[name];
      expect(
        maxDiff(
          ref.t.map((t) => fn(t).act),
          ref.act,
        ),
      ).toBeLessThan(1e-15);
      expect(
        maxDiff(
          ref.t.map((t) => fn(t).iob),
          ref.iob,
        ),
      ).toBeLessThan(1e-12);
    }
  });
});

describe('drift and disturbances alone (spec §7.6)', () => {
  it('daily patterns match', () => {
    const v = load<Record<string, number[]>>('patterns.json');
    for (const [cls] of PATTERN_CLASSES) {
      expect(maxDiff(dailyPattern(cls, 0.31), v[cls] ?? [])).toBeLessThan(1e-6);
    }
  });

  const v = load<{
    cases: {
      kind: string;
      minutes: number | null;
      severity: number | null;
      grams: number | null;
      g: number[];
    }[];
    pattern_alone: Record<string, number[]>;
  }>('disturbances.json');
  const p = referenceAdult();

  for (const c of v.cases) {
    const label = c.grams === null ? `${c.minutes} min, severity ${c.severity}` : `${c.grams} g`;
    it(`${c.kind} (${label})`, () => {
      if (!isDisturbanceKind(c.kind)) throw new Error(c.kind);
      const sim = new Sim(p, 0.8);
      const vr = new Variability(1, { level: 'off' });
      const g: number[] = [];
      for (let m = 0; m < 60 + 1440; m++) {
        if (sim.t === 60) {
          vr.start(c.kind, sim, {
            minutes: c.minutes ?? undefined,
            sev: c.severity ?? undefined,
            grams: c.grams ?? undefined,
          });
        }
        vr.tick(sim);
        sim.step();
        g.push(sim.g);
      }
      expect(maxDiff(every5th(g), c.g)).toBeLessThan(1e-4);
    });
  }

  it('each daily pattern by itself, third day', () => {
    for (const [cls] of PATTERN_CLASSES) {
      const sim = new Sim(p, 0.8);
      const vr = new Variability(1, {
        level: 'off',
        drift: 1,
        pattern: cls,
        sources: { dawn_mean: 0, dawn_sd: 0, sens_fast_sd: 0, sens_slow_sd: 0 },
      });
      const g: number[] = [];
      for (let m = 0; m < 3 * 1440; m++) {
        vr.tick(sim);
        sim.step();
        g.push(sim.g);
      }
      const third = g.filter((_, i) => i >= 2 * 1440 && (i - 2 * 1440) % 10 === 0);
      expect(maxDiff(third, v.pattern_alone[cls] ?? [])).toBeLessThan(1e-4);
    }
  });
});

describe('seeded variability runs (spec §9.1)', () => {
  interface SeededCase {
    level: Level;
    seed: number;
    meals: boolean;
    days: number;
    options: { counting?: boolean; drift?: number; chaos?: number };
    pattern: PatternClass;
    g: number[];
    c: number[];
    log: [number, string, number, number][];
  }
  const v =
    load<Record<string, SeededCase | { g: number[]; pattern: PatternClass }>>('seeded.json');
  const p = referenceAdult();

  for (const [name, ref] of Object.entries(v)) {
    if (!('log' in ref)) continue;
    it(`${name}: same draws, same glucose`, () => {
      const out = openLoopDays(p, 0.8, 50, 10, {
        seed: ref.seed,
        days: ref.days,
        level: ref.level,
        meals: ref.meals,
        ...ref.options,
      });
      const vr = out.variability;
      expect(vr.pattern).toBe(ref.pattern);
      const log = vr.log.map((e) => [e.t, e.kind, e.amount, e.sev] as const);
      expect(log.map(([t, k]) => [t, k])).toEqual(ref.log.map(([t, k]) => [t, k]));
      for (let i = 0; i < log.length; i++) {
        expect(log[i]?.[2]).toBeCloseTo(ref.log[i]?.[2] ?? NaN, 5);
        expect(log[i]?.[3]).toBeCloseTo(ref.log[i]?.[3] ?? NaN, 5);
      }
      expect(maxDiff(every5th(out.g), ref.g)).toBeLessThan(TOL);
      expect(maxDiff(every5th(out.c), ref.c)).toBeLessThan(TOL);
    });
  }

  it('S3: one fasting day at realistic, seed 1, hourly', () => {
    const ref = v['S3-hourly-1'] as { g: number[]; pattern: PatternClass };
    const sim = new Sim(p, 0.8);
    const vr = new Variability(1, { level: 'realistic' });
    const row: number[] = [];
    for (let m = 0; m < 1440; m++) {
      vr.tick(sim);
      sim.step();
      if (sim.t % 60 === 0) row.push(sim.g);
    }
    expect(vr.pattern).toBe(ref.pattern);
    expect(maxDiff(row, ref.g)).toBeLessThan(TOL);
  });
});

describe('the fit (spec §4.3)', () => {
  const v = load<
    Record<
      string,
      {
        weight: number;
        basal: number;
        isf: number;
        cr: number;
        ks: number;
        egp0: number;
        vg: number;
        achieved_isf: number;
        achieved_cr: number;
      }
    >
  >('presets.json');

  it('knows the same presets', () => {
    expect(Object.keys(PRESETS).sort()).toEqual(Object.keys(v).sort());
  });

  for (const [name, ref] of Object.entries(v)) {
    it(`${name} fits to the reference's parameters and reaches its targets`, () => {
      const q = fit(ref);
      expect(q.egp0).toBeCloseTo(ref.egp0, 8);
      expect(q.vg).toBeCloseTo(ref.vg, 7);
      expect(q.ks).toBeCloseTo(ref.ks, 7);
      expect(Math.abs(correctionTest(q, ref.basal) / ref.isf - 1)).toBeLessThan(0.005);
      expect(Math.abs(mealTest(q, ref.basal) / ref.cr - 1)).toBeLessThan(0.005);
    }, 120_000);
  }
});
