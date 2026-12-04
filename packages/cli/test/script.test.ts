import { describe, expect, it } from 'vitest';
import { ScriptError, parseScript, runScript, scriptCsv } from '@phantom/model';

describe('patient scripts', () => {
  it('run the reference adult flat in the deterministic mode', () => {
    const r = runScript(
      parseScript({ patient: 'reference', minutes: 120, variability: { level: 'off' } }),
    );
    expect(r.rows).toHaveLength(120);
    for (const row of r.rows) expect(Math.abs(row.plasma - 100)).toBeLessThan(1e-6);
    expect(r.rows.filter((x) => x.sensor !== null)).toHaveLength(24);
  });

  it('apply timed events and write CSV', () => {
    const r = runScript(
      parseScript({
        patient: 'reference',
        minutes: 300,
        variability: { level: 'off' },
        sensor: false,
        events: [
          { t: 0, kind: 'carbs', grams: 30 },
          { t: 60, kind: 'disturbance', type: 'stress', minutes: 60, severity: 1 },
          { t: 120, kind: 'basal', rate: 0 },
          { t: 130, kind: 'sensor', type: 'dropout', minutes: 30 },
        ],
      }),
    );
    expect(Math.max(...r.rows.map((x) => x.plasma))).toBeGreaterThan(150);
    expect(r.rows[200]?.basal).toBe(0);
    expect(r.log.map((e) => e.kind)).toEqual(['stress']);
    const csv = scriptCsv(r).split('\n');
    expect(csv[0]).toMatch(/^minute,plasma_mgdl/);
    expect(csv).toHaveLength(302);
  });

  it('refuse a malformed script with a plain message', () => {
    expect(() => parseScript({ minutes: 0 })).toThrow(ScriptError);
    expect(() => parseScript({ minutes: 60, patient: 'nobody' })).toThrow(/unknown patient/);
    expect(() =>
      parseScript({ minutes: 60, events: [{ t: 5, kind: 'disturbance', type: 'gremlins' }] }),
    ).toThrow(/disturbance kind/);
  });
});
