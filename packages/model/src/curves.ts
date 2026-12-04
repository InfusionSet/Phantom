/**
 * Insulin action curves the loops use (model spec §5.2). Each returns the activity
 * (fraction of the dose's effect per minute; it integrates to 1) and the fraction still
 * on board, t minutes after a dose. The physiological core does not use these; the
 * mirror core can.
 */

export interface CurvePoint {
  act: number;
  iob: number;
}

export type Curve = (t: number) => CurvePoint;

/** The exponential curve of Loop, oref0/oref1, AndroidAPS and Trio, with peak tp and duration td (minutes). */
export function exponentialCurve(t: number, peak = 75.0, dia = 300.0): CurvePoint {
  if (t <= 0) return { act: 0.0, iob: 1.0 };
  if (t >= dia) return { act: 0.0, iob: 0.0 };
  const tau = (peak * (1 - peak / dia)) / (1 - (2 * peak) / dia);
  const a = (2 * tau) / dia;
  const s = 1 / (1 - a + (1 + a) * Math.exp(-dia / tau));
  const act = (s / tau ** 2) * t * (1 - t / dia) * Math.exp(-t / tau);
  const iob =
    1 - s * (1 - a) * ((t ** 2 / (tau * dia * (1 - a)) - t / tau - 1) * Math.exp(-t / tau) + 1);
  return { act, iob };
}

/** oref0's first curve: a triangle peaking at 75 min for a 3 h DIA, the time axis scaled for other DIAs. */
export function bilinearCurve(t: number, dia = 180.0): CurvePoint {
  if (t <= 0) return { act: 0.0, iob: 1.0 };
  if (t >= dia) return { act: 0.0, iob: 0.0 };
  const peak = (dia * 75.0) / 180.0;
  const h = 2.0 / dia;
  if (t < peak) {
    const act = (h * t) / peak;
    return { act, iob: 1 - 0.5 * act * t };
  }
  const act = (h * (dia - t)) / (dia - peak);
  return { act, iob: 0.5 * act * (dia - t) };
}

export const CURVES = {
  'exp-rapid': (t: number) => exponentialCurve(t, 75.0, 360.0),
  'exp-ultra-rapid': (t: number) => exponentialCurve(t, 55.0, 360.0),
  'exp-lyumjev': (t: number) => exponentialCurve(t, 45.0, 360.0),
  'exp-rapid-5h': (t: number) => exponentialCurve(t, 75.0, 300.0),
  'bilinear-3h': (t: number) => bilinearCurve(t, 180.0),
  'bilinear-5h': (t: number) => bilinearCurve(t, 300.0),
} satisfies Record<string, Curve>;

export type CurveName = keyof typeof CURVES;

export function isCurveName(name: string): name is CurveName {
  return Object.hasOwn(CURVES, name);
}
