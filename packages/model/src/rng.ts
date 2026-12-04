/**
 * The random generator of the model spec (§8.3): SplitMix64 with Box–Muller normals, in exact
 * 64-bit arithmetic (BigInt), so a seeded run draws the same numbers in any language.
 *
 * Check value: seed 1 gives 910a2dec89025cc1, beeb8da1658eec67, f893a2eefb32555e.
 */

const MASK = (1n << 64n) - 1n;
const GOLDEN = 0x9e3779b97f4a7c15n;
const MIX1 = 0xbf58476d1ce4e5b9n;
const MIX2 = 0x94d049bb133111ebn;
const STREAM_STEP = 0x632be59bd9b4e019n;
const TWO_53 = 2 ** 53;

/** A generator's whole state, for checkpoints: the 64-bit state as hex and the kept normal. */
export interface RngState {
  s: string;
  spare: number | null;
}

export class Rng {
  private s: bigint;
  private spare: number | null = null;

  constructor(seed: bigint | number) {
    this.s = BigInt(seed) & MASK;
  }

  /** The next 64-bit output. */
  u64(): bigint {
    this.s = (this.s + GOLDEN) & MASK;
    let z = this.s;
    z = ((z ^ (z >> 30n)) * MIX1) & MASK;
    z = ((z ^ (z >> 27n)) * MIX2) & MASK;
    return z ^ (z >> 31n);
  }

  /** Uniform in (0, 1): ((u64 >> 11) + 0.5) / 2^53. */
  uniform(): number {
    return (Number(this.u64() >> 11n) + 0.5) / TWO_53;
  }

  /** Standard normal by Box–Muller; the second value of each pair is kept for the next call. */
  normal(): number {
    if (this.spare !== null) {
      const v = this.spare;
      this.spare = null;
      return v;
    }
    const u1 = this.uniform();
    const u2 = this.uniform();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    this.spare = r * Math.sin(2 * Math.PI * u2);
    return r * Math.cos(2 * Math.PI * u2);
  }

  snapshot(): RngState {
    return { s: this.s.toString(16), spare: this.spare };
  }

  static restore(state: RngState): Rng {
    const r = new Rng(BigInt(`0x${state.s}`));
    r.spare = state.spare;
    return r;
  }
}

/**
 * Seed of random stream k: the first output of a SplitMix64 started at
 * seed + (k + 1) · 0x632BE59BD9B4E019.
 */
export function streamSeed(seed: bigint | number, k: number): bigint {
  return new Rng((BigInt(seed) + STREAM_STEP * BigInt(k + 1)) & MASK).u64();
}

/** A 64-bit value as 16 hex digits, as the spec prints them. */
export function hex64(v: bigint): string {
  return v.toString(16).padStart(16, '0');
}
