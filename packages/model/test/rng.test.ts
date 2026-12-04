import { describe, expect, it } from 'vitest';
import { createRng, mgdlToMmol, mmolToMgdl } from '@phantom/model';

describe('createRng', () => {
  it('repeats exactly for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('differs between seeds', () => {
    expect(createRng(1).next()).not.toBe(createRng(2).next());
  });

  it('stays in [0, 1)', () => {
    const r = createRng(7);
    for (let i = 0; i < 10_000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('gives normals with mean near 0 and sd near 1', () => {
    const r = createRng(123);
    const n = 20_000;
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const v = r.normal();
      sum += v;
      sq += v * v;
    }
    const mean = sum / n;
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.abs(Math.sqrt(sq / n - mean * mean) - 1)).toBeLessThan(0.03);
  });
});

describe('units', () => {
  it('round-trips mg/dL and mmol/L', () => {
    expect(mmolToMgdl(mgdlToMmol(123))).toBeCloseTo(123, 10);
    expect(mgdlToMmol(180.182)).toBeCloseTo(10, 6);
  });
});
