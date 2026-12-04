import { describe, expect, it } from 'vitest';
import { Rng, hex64, mgdlToMmol, mmolToMgdl, roundHalfEven, streamSeed } from '@phantom/model';

describe('Rng (SplitMix64)', () => {
  it('gives the check value of the spec', () => {
    const r = new Rng(1);
    expect([r.u64(), r.u64(), r.u64()].map(hex64)).toEqual([
      '910a2dec89025cc1',
      'beeb8da1658eec67',
      'f893a2eefb32555e',
    ]);
  });

  it('repeats exactly for the same seed and differs between seeds', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 100; i++) expect(a.uniform()).toBe(b.uniform());
    expect(new Rng(1).uniform()).not.toBe(new Rng(2).uniform());
  });

  it('stays inside (0, 1)', () => {
    const r = new Rng(7);
    for (let i = 0; i < 10_000; i++) {
      const v = r.uniform();
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('gives normals with mean near 0 and SD near 1', () => {
    const r = new Rng(123);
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

  it('resumes exactly from a snapshot, the kept normal included', () => {
    const a = new Rng(99);
    a.normal();
    const b = Rng.restore(JSON.parse(JSON.stringify(a.snapshot())) as ReturnType<Rng['snapshot']>);
    for (let i = 0; i < 10; i++) expect(b.normal()).toBe(a.normal());
  });

  it('takes seeds above 2^53 exactly', () => {
    expect(hex64(streamSeed(2n ** 63n + 5n, 0))).toBe('2869c9e6d97cb12f');
  });
});

describe('numbers', () => {
  it('round a half to the even neighbour, as the reference does', () => {
    expect([0.5, 1.5, 2.5, -0.5, 2.4999, 2.5001].map(roundHalfEven)).toEqual([0, 2, 2, 0, 2, 3]);
  });

  it('round-trip mg/dL and mmol/L', () => {
    expect(mmolToMgdl(mgdlToMmol(123))).toBeCloseTo(123, 10);
    expect(mgdlToMmol(180.16)).toBeCloseTo(10, 6);
  });
});
