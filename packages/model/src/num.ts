/**
 * Small numeric helpers that keep the TypeScript model in step with the research model,
 * which is Python: its sum() of floats is compensated (Neumaier) and its round() rounds a
 * half to the even neighbour.
 */

/** Sum with Neumaier compensation, as Python 3.12's built-in sum() does for floats. */
export function compensatedSum(values: Iterable<number>): number {
  let s = 0.0;
  let c = 0.0;
  for (const x of values) {
    const t = s + x;
    if (Math.abs(s) >= Math.abs(x)) c += s - t + x;
    else c += x - t + s;
    s = t;
  }
  return c !== 0 && Number.isFinite(c) ? s + c : s;
}

/** Round to the nearest integer, a half to the even neighbour (Python's round()). */
export function roundHalfEven(v: number): number {
  const f = Math.floor(v);
  const d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
