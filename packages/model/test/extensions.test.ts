/**
 * The opt-in parts of the patient (spec §5.5, §5.6, §6.4 and the digestion event of §7.5): a
 * ceiling on gut absorption, digestion slowed or stopped, absorption that slows with the size
 * of the insulin depot, and a fast route for the ultra-rapid insulins. All are off unless a
 * patient asks for them, and with them off the model is the one the golden vectors check.
 */
import { describe, expect, it } from 'vitest';
import {
  DOSE_DEPENDENT_INSULINS,
  MMOL_PER_G,
  PRESETS,
  Sim,
  UG_CEIL,
  Variability,
  clearance,
  correctionTest,
  fit,
  generateHistory,
  insulinParameters,
  mealTest,
  referenceAdult,
  runScript,
  type Patient,
} from '@phantom/model';

const ref = referenceAdult();

/** Plasma insulin above basal after a bolus, minute by minute. */
function bolusCurve(p: Patient, units: number, minutes = 900): number[] {
  const a = new Sim(p, 0.8);
  const b = new Sim(p, 0.8);
  a.bolus(units);
  const out: number[] = [];
  for (let m = 0; m < minutes; m++) {
    a.step();
    b.step();
    out.push(a.plasmaInsulin - b.plasmaInsulin);
  }
  return out;
}

function peakMinute(c: readonly number[]): number {
  return c.indexOf(Math.max(...c)) + 1;
}

/** Minutes by which a quarter, a half and three quarters of a meal have appeared, and the peak flux in g/min. */
function appearance(p: Patient, grams: number): { q: number[]; peak: number; total: number } {
  const sim = new Sim(p, 0.8);
  sim.meal(grams, 'mixed');
  const cum: number[] = [];
  let acc = 0;
  let peak = 0;
  for (let m = 0; m < 24 * 60; m++) {
    sim.step();
    acc += sim.carbAbsorption;
    peak = Math.max(peak, sim.carbAbsorption);
    cum.push(acc);
  }
  const q = [0.25, 0.5, 0.75].map((f) => cum.findIndex((v) => v >= f * acc) + 1);
  return { q, peak, total: acc };
}

describe('with every extension off', () => {
  it('a patient that names them as 0 runs exactly as one that does not have them', () => {
    const plain: Patient = { ...ref };
    delete plain.ugCeil;
    delete plain.depotSlow;
    delete plain.depotHalf;
    delete plain.fastFraction;
    const a = new Sim(plain, 0.8);
    const b = new Sim({ ...ref, ugCeil: 0, depotSlow: 0, fastFraction: 0 }, 0.8);
    for (const s of [a, b]) {
      s.meal(90, 'high-fat');
      s.bolus(9);
    }
    for (let m = 0; m < 600; m++) {
      a.step();
      b.step();
      expect(b.g).toBe(a.g);
    }
  });

  it('restores a snapshot written before the digestion modifier existed', () => {
    const sim = new Sim(ref, 0.8);
    sim.meal(40);
    for (let m = 0; m < 30; m++) sim.step();
    const old = sim.snapshot();
    delete old.gutMult;
    const back = Sim.restore(old);
    expect(back.gutMult).toBe(1);
    sim.step();
    back.step();
    expect(back.g).toBe(sim.g);
  });
});

describe('the ceiling on gut absorption (§6.4)', () => {
  const capped: Patient = { ...ref, ugCeil: UG_CEIL };
  const ceilGMin = (UG_CEIL * ref.weight) / MMOL_PER_G;

  it('leaves a small meal as it was', () => {
    const a = appearance(ref, 20);
    const b = appearance(capped, 20);
    expect(b.q).toEqual(a.q);
    expect(b.peak).toBeCloseTo(a.peak, 12);
  });

  it('holds the flux of a large meal at the ceiling and loses no carbohydrate', () => {
    const a = appearance(ref, 121);
    const b = appearance(capped, 121);
    expect(a.peak).toBeGreaterThan(1.5 * ceilGMin);
    expect(b.peak).toBeLessThanOrEqual(ceilGMin * 1.0001);
    expect(Math.abs(b.total / (121 * ref.ag) - 1)).toBeLessThan(0.005);
  });

  it('gives a 121 g meal the timing measured in type 1 diabetes', () => {
    // [Ell13], high-glycaemic-load meal: a quarter, a half and three quarters by 56, 100 and 153 min
    const { q } = appearance(capped, 121);
    expect(q[0]).toBeGreaterThan(45);
    expect(q[0]).toBeLessThan(70);
    expect(q[1]).toBeGreaterThan(90);
    expect(q[1]).toBeLessThan(125);
    expect(q[2]).toBeGreaterThan(140);
    expect(q[2]).toBeLessThan(180);
    // without the ceiling the same meal is half absorbed by 67 min
    expect(appearance(ref, 121).q[1]).toBeLessThan(70);
  });

  it('caps several meals in the gut together', () => {
    const sim = new Sim(capped, 0.8);
    sim.meal(80, 'fast');
    sim.meal(80, 'slow');
    let peak = 0;
    let acc = 0;
    for (let m = 0; m < 24 * 60; m++) {
      sim.step();
      peak = Math.max(peak, sim.carbAbsorption);
      acc += sim.carbAbsorption;
    }
    expect(peak).toBeLessThanOrEqual(ceilGMin * 1.0001);
    expect(Math.abs(acc / (160 * ref.ag) - 1)).toBeLessThan(0.005);
  });
});

describe('digestion slowed or stopped (§7.5)', () => {
  it('holds a meal in the gut while digestion is stopped, and absorbs it afterwards', () => {
    const sim = new Sim(ref, 0.8);
    const v = new Variability(1, { level: 'off' });
    v.startHand('digestion', sim, { factor: 0, minutes: 180 });
    sim.meal(60, 'mixed');
    let absorbed = 0;
    for (let m = 0; m < 180; m++) {
      v.tick(sim);
      sim.step();
      absorbed += sim.carbAbsorption;
    }
    expect(absorbed).toBe(0);
    expect(sim.carbsInGut).toBeCloseTo(60, 6);
    expect(Math.abs(sim.g - 100)).toBeLessThan(1e-6);
    for (let m = 0; m < 24 * 60; m++) {
      v.tick(sim);
      sim.step();
      absorbed += sim.carbAbsorption;
    }
    expect(sim.gutMult).toBe(1);
    expect(Math.abs(absorbed / (60 * ref.ag) - 1)).toBeLessThan(0.005);
  });

  it('slows a meal by the factor given', () => {
    const half = (factor: number): number => {
      const sim = new Sim(ref, 0.8);
      const v = new Variability(1, { level: 'off' });
      if (factor < 1) v.startHand('digestion', sim, { factor, minutes: 24 * 60 });
      sim.meal(40, 'mixed');
      let acc = 0;
      for (let m = 0; m < 20 * 60; m++) {
        v.tick(sim);
        sim.step();
        acc += sim.carbAbsorption;
        if (acc >= 0.5 * 40 * ref.ag) return m + 1;
      }
      return Infinity;
    };
    const normal = half(1);
    expect(half(0.25) / normal).toBeGreaterThan(3.8);
    expect(half(0.25) / normal).toBeLessThan(4.2);
  });

  it('can be scripted', () => {
    const base = { patient: 'reference', minutes: 240, sensor: false as const };
    const eaten = runScript({ ...base, events: [{ t: 10, kind: 'carbs', grams: 50 }] });
    const sick = runScript({
      ...base,
      events: [
        { t: 0, kind: 'event', type: 'digestion', factor: 0.1, minutes: 600 },
        { t: 10, kind: 'carbs', grams: 50 },
      ],
    });
    const rise = (r: typeof eaten): number => (r.rows[119]?.plasma ?? 0) - 100;
    expect(rise(eaten)).toBeGreaterThan(100);
    expect(rise(sick)).toBeLessThan(0.25 * rise(eaten));
  });
});

describe('absorption that slows with the size of the depot (§5.5)', () => {
  const dose: Patient = { ...ref, ...DOSE_DEPENDENT_INSULINS.rapid };

  it('still holds glucose flat on the basal', () => {
    const sim = new Sim(dose, 0.8);
    const i0 = sim.plasmaInsulin;
    for (let m = 0; m < 600; m++) sim.step();
    expect(Math.abs(sim.g - 100)).toBeLessThan(1e-6);
    expect(Math.abs(sim.plasmaInsulin / i0 - 1)).toBeLessThan(1e-9);
  });

  it('absorbs every unit, however large the dose', () => {
    for (const units of [2, 30, 90]) {
      const c = bolusCurve(dose, units, 48 * 60);
      const absorbed = (c.reduce((a, b) => a + b, 0) * clearance(dose)) / 1000;
      expect(Math.abs(absorbed / units - 1)).toBeLessThan(0.005);
    }
  });

  it('peaks later the larger the dose, where the plain patient does not', () => {
    const plain = [2, 10, 30, 50].map((u) => peakMinute(bolusCurve(ref, u)));
    expect(new Set(plain).size).toBe(1);
    const peaks = [2, 10, 30, 50, 90].map((u) => peakMinute(bolusCurve(dose, u)));
    for (let k = 1; k < peaks.length; k++) {
      expect(peaks[k] as number).toBeGreaterThan(peaks[k - 1] as number);
    }
    // an ordinary dose (0.2 U/kg) keeps the plasma peak of rapid insulin, about 70 min [Hei15]
    const usual = peakMinute(bolusCurve(dose, 14));
    expect(usual).toBeGreaterThan(64);
    expect(usual).toBeLessThan(78);
    // 30 U against 10 U: later by a quarter or more; measured 1.6 times in obese people [Gag10]
    expect((peaks[2] as number) / (peaks[1] as number)).toBeGreaterThan(1.15);
  });
});

describe('the fast route of the ultra-rapid insulins (§5.6)', () => {
  const fast: Patient = { ...ref, ...DOSE_DEPENDENT_INSULINS['ultra-rapid-lispro'] };
  const slow: Patient = { ...ref, ...DOSE_DEPENDENT_INSULINS.rapid };
  const halfMax = (c: readonly number[]): number => {
    const top = Math.max(...c);
    return c.findIndex((x) => x >= top / 2) + 1;
  };

  it('holds glucose flat on the basal and absorbs every unit', () => {
    const sim = new Sim(fast, 0.8);
    for (let m = 0; m < 600; m++) sim.step();
    expect(Math.abs(sim.g - 100)).toBeLessThan(1e-6);
    const c = bolusCurve(fast, 10, 48 * 60);
    expect(Math.abs((c.reduce((a, b) => a + b, 0) * clearance(fast)) / 1000 / 10 - 1)).toBeLessThan(
      0.005,
    );
  });

  it('starts about twice as fast and peaks sooner, as measured', () => {
    // [Lin20], [Lyu]: half-maximum at 13 min against 27 for lispro; plasma peak at 57 min
    const u = bolusCurve(fast, 14);
    const r = bolusCurve(slow, 14);
    expect(halfMax(u) / halfMax(r)).toBeLessThan(0.6);
    expect(halfMax(u)).toBeLessThan(15);
    expect(peakMinute(u)).toBeGreaterThan(50);
    expect(peakMinute(u)).toBeLessThan(64);
    expect(peakMinute(u)).toBeLessThan(peakMinute(r));
  });
});

describe('fitting a patient that has the extensions', () => {
  it('reaches its basal, ISF and carb ratio', () => {
    const target = PRESETS['adult-resistant'];
    const q = fit(target, {
      over: { ...DOSE_DEPENDENT_INSULINS['ultra-rapid-lispro'], ugCeil: UG_CEIL },
    });
    expect(q.depotSlow).toBe(1.5);
    expect(q.ugCeil).toBe(UG_CEIL);
    const sim = new Sim(q, target.basal);
    for (let m = 0; m < 300; m++) sim.step();
    expect(Math.abs(sim.g - 100)).toBeLessThan(1e-3);
    expect(Math.abs(correctionTest(q, target.basal) / target.isf - 1)).toBeLessThan(0.005);
    expect(Math.abs(mealTest(q, target.basal) / target.cr - 1)).toBeLessThan(0.005);
  }, 300_000);
});

describe('choosing the extensions by name', () => {
  it('gives the plain insulin unless asked, and the whole set when asked', () => {
    expect(insulinParameters('rapid')).toEqual({ tmaxI: 55 });
    expect(insulinParameters('ultra-rapid-lispro', false)).toEqual({ tmaxI: 42 });
    expect(insulinParameters('rapid', true)).toEqual({
      ...DOSE_DEPENDENT_INSULINS.rapid,
      ugCeil: UG_CEIL,
    });
    expect(insulinParameters('faster-aspart', true).fastFraction).toBe(0.12);
  });

  it('leaves a generated history as it was unless asked', () => {
    const plain = generateHistory({ seed: 3, days: 3 });
    const off = generateHistory({ seed: 3, days: 3, doseEffects: false });
    expect(off.readings).toEqual(plain.readings);
    const on = generateHistory({ seed: 3, days: 3, doseEffects: true });
    expect(on.readings).not.toEqual(plain.readings);
    // the same person on the same days: the same meals and doses, a little later
    expect(Math.abs(on.stats.mean - plain.stats.mean)).toBeLessThan(25);
    expect(on.days.map((d) => d.carbs)).toEqual(plain.days.map((d) => d.carbs));
  }, 120_000);
});
