/**
 * The sensor (model spec §8.2) and its faults. Read once every 5 minutes. The error has a
 * calibration part that lasts the sensor's life (gain and offset) and a second-order
 * autoregressive part that wanders from one reading to the next.
 *
 * Sensor events (a false low while lying on the sensor, a gap) belong to the sensor, not the
 * body. The ones that happen by themselves are drawn from stream 16 of the run seed, so
 * neither the body's streams nor the sensor's own noise sequence is disturbed.
 */
import { clamp, roundHalfEven } from './num.js';
import { Rng, streamSeed, type RngState } from './rng.js';

export interface SensorSettings {
  /** Long-run SD of the noise, mg/dL (0 for none). */
  sd: number;
  a1: number;
  a2: number;
  /** SD of the gain drawn for each sensor. */
  gainSd: number;
  /** SD of the offset drawn for each sensor, mg/dL. */
  offsetSd: number;
}

export const SENSOR_DEFAULTS: Readonly<SensorSettings> = Object.freeze({
  sd: 7.9,
  a1: 1.3,
  a2: -0.46,
  gainSd: 0.05,
  offsetSd: 4.0,
});

/** Readings are limited to this range: the "LOW" and "HIGH" of real sensors. */
export const READING_MIN = 39;
export const READING_MAX = 401;

export interface SensorSnapshot {
  settings: SensorSettings;
  rng: RngState;
  gain: number;
  offset: number;
  e1: number;
  e2: number;
}

export class Sensor {
  readonly settings: SensorSettings;
  gain: number;
  offset: number;
  private rng: Rng;
  private readonly wSd: number;
  private e1: number;
  private e2: number;

  /** A sensor draws its gain, offset, e₋₂ and e₋₁ in that order from its own seed. */
  constructor(seed: bigint | number = 1, settings: Partial<SensorSettings> = {}) {
    const s = { ...SENSOR_DEFAULTS, ...settings };
    this.settings = s;
    this.rng = new Rng(seed);
    const rho1 = s.a1 / (1 - s.a2);
    this.wSd = s.sd * Math.sqrt(((1 + s.a2) * ((1 - s.a2) ** 2 - s.a1 ** 2)) / (1 - s.a2));
    this.gain = 1.0 + s.gainSd * this.rng.normal();
    this.offset = s.offsetSd * this.rng.normal();
    this.e2 = s.sd * this.rng.normal();
    this.e1 = rho1 * this.e2 + s.sd * Math.sqrt(1 - rho1 ** 2) * this.rng.normal();
  }

  /** The next reading (mg/dL, a whole number in 39–401) for an interstitial glucose in mg/dL. */
  read(interstitialMgdl: number): number {
    return limitReading(this.raw(interstitialMgdl));
  }

  /** The next reading before rounding and limits, so faults can act on it first. */
  raw(interstitialMgdl: number): number {
    const s = this.settings;
    const e = s.a1 * this.e1 + s.a2 * this.e2 + this.wSd * this.rng.normal();
    this.e2 = this.e1;
    this.e1 = e;
    return this.gain * interstitialMgdl + this.offset + e;
  }

  snapshot(): SensorSnapshot {
    return {
      settings: { ...this.settings },
      rng: this.rng.snapshot(),
      gain: this.gain,
      offset: this.offset,
      e1: this.e1,
      e2: this.e2,
    };
  }

  static restore(s: SensorSnapshot): Sensor {
    const sensor = new Sensor(1, s.settings);
    sensor.rng = Rng.restore(s.rng);
    sensor.gain = s.gain;
    sensor.offset = s.offset;
    sensor.e1 = s.e1;
    sensor.e2 = s.e2;
    return sensor;
  }
}

export function limitReading(v: number): number {
  return clamp(roundHalfEven(v), READING_MIN, READING_MAX);
}

// ---------------------------------------------------------------------------------------
// Sensor faults
// ---------------------------------------------------------------------------------------

export const SENSOR_FAULT_KINDS = ['compression', 'dropout', 'stuck', 'jump', 'drift'] as const;
export type SensorFaultKind = (typeof SENSOR_FAULT_KINDS)[number];

export function isSensorFaultKind(v: string): v is SensorFaultKind {
  return (SENSOR_FAULT_KINDS as readonly string[]).includes(v);
}

/** The random stream the sensor events are drawn from. */
export const SENSOR_EVENT_STREAM = 16;

/** Sensor events at chaos 1 (spec §7.6, row 16). */
export const SENSOR_EVENTS = {
  /** A false low while lying on the sensor: 24·s mg/dL deep for 45 min, between 00:00 and 06:00. */
  compression: { rate: 0.1, minutes: 45, depthPerSeverity: 24.0, sev: [0.5, 1.5] as const },
  /** A gap with no readings, at any hour. */
  dropout: { rate: 0.2, minutes: [10, 30] as const },
} as const;

export interface SensorFault {
  id: string;
  kind: SensorFaultKind;
  start: number;
  end: number;
  /**
   * compression: depth, mg/dL; jump: the step in mg/dL; drift: the gain change reached at the
   * end (0.1 = readings 10 % high); dropout and stuck: unused.
   */
  magnitude: number;
  source: 'body' | 'hand';
}

export interface SensorFaultsSnapshot {
  rng: RngState;
  chaos: number;
  rates: { compression: number; dropout: number };
  active: SensorFault[];
  counter: number;
  lastReading: number | null;
}

export interface SensorFaultOptions {
  chaos?: number;
  compressionRate?: number;
  dropoutRate?: number;
}

/**
 * Faults on top of the sensor's own error. Call tick() once a simulated minute (minute 0 is
 * midnight) and apply() to each reading.
 */
export class SensorFaults {
  active: SensorFault[] = [];
  /** Every fault that started, in order. */
  readonly log: SensorFault[] = [];
  private rng: Rng;
  private chaos: number;
  private rates: { compression: number; dropout: number };
  private counter = 0;
  private lastReading: number | null = null;

  constructor(seed: bigint | number, opts: SensorFaultOptions = {}) {
    this.rng = new Rng(streamSeed(seed, SENSOR_EVENT_STREAM));
    this.chaos = opts.chaos ?? 1.0;
    this.rates = {
      compression: opts.compressionRate ?? SENSOR_EVENTS.compression.rate,
      dropout: opts.dropoutRate ?? SENSOR_EVENTS.dropout.rate,
    };
  }

  configure(opts: SensorFaultOptions): void {
    if (opts.chaos !== undefined) this.chaos = opts.chaos;
    if (opts.compressionRate !== undefined) this.rates.compression = opts.compressionRate;
    if (opts.dropoutRate !== undefined) this.rates.dropout = opts.dropoutRate;
  }

  /** The model's own sensor events: one uniform draw a minute for each kind, compression first. */
  tick(t: number): void {
    const tod = ((t % 1440) + 1440) % 1440;
    this.active = this.active.filter((f) => t < f.end + (f.kind === 'compression' ? 10 : 0));
    if (!this.chaos) return;
    const sevFactor = Math.min(1.5, 0.5 + 0.5 * this.chaos);
    if (tod < 360) {
      const rate = this.rates.compression * this.chaos;
      if (rate > 0 && this.rng.uniform() < rate / 360.0) {
        const [lo, hi] = SENSOR_EVENTS.compression.sev;
        const sev = (lo + (hi - lo) * this.rng.uniform()) * sevFactor;
        this.start('compression', t, {
          minutes: SENSOR_EVENTS.compression.minutes,
          magnitude: SENSOR_EVENTS.compression.depthPerSeverity * sev,
          source: 'body',
        });
      }
    }
    const rate = this.rates.dropout * this.chaos;
    if (rate > 0 && this.rng.uniform() < rate / 1440.0) {
      const [lo, hi] = SENSOR_EVENTS.dropout.minutes;
      this.start('dropout', t, {
        minutes: Math.trunc(lo + (hi - lo) * this.rng.uniform()),
        magnitude: 0,
        source: 'body',
      });
    }
  }

  start(
    kind: SensorFaultKind,
    t: number,
    opts: { minutes: number; magnitude?: number; source?: 'body' | 'hand' },
  ): SensorFault {
    this.counter += 1;
    const fault: SensorFault = {
      id: `s${this.counter}`,
      kind,
      start: t,
      end: t + opts.minutes,
      magnitude: opts.magnitude ?? 0,
      source: opts.source ?? 'hand',
    };
    this.active.push(fault);
    this.log.push(fault);
    return fault;
  }

  /** End a fault now. */
  cancel(id: string, t: number): boolean {
    const f = this.active.find((a) => a.id === id);
    if (!f) return false;
    f.end = Math.min(f.end, t);
    return true;
  }

  /**
   * A reading after the faults in force at minute t: null for no reading. `raw` is the
   * sensor's value before rounding.
   */
  apply(t: number, raw: number): number | null {
    let v = raw;
    let gap = false;
    let stuck = false;
    for (const f of this.active) {
      if (t < f.start) continue;
      switch (f.kind) {
        case 'compression':
          // in over 10 minutes, out over 10 minutes after its end
          v -= f.magnitude * trapezoid(t, f.start, f.end - 10, 10, 10);
          break;
        case 'dropout':
          if (t < f.end) gap = true;
          break;
        case 'stuck':
          if (t < f.end) stuck = true;
          break;
        case 'jump':
          if (t < f.end) v += f.magnitude;
          break;
        case 'drift':
          if (t < f.end) v *= 1 + (f.magnitude * (t - f.start)) / Math.max(1, f.end - f.start);
          break;
      }
    }
    if (gap) return null;
    if (stuck && this.lastReading !== null) return this.lastReading;
    const reading = limitReading(v);
    this.lastReading = reading;
    return reading;
  }

  snapshot(): SensorFaultsSnapshot {
    return {
      rng: this.rng.snapshot(),
      chaos: this.chaos,
      rates: { ...this.rates },
      active: this.active.map((f) => ({ ...f })),
      counter: this.counter,
      lastReading: this.lastReading,
    };
  }

  static restore(s: SensorFaultsSnapshot): SensorFaults {
    const f = new SensorFaults(1, {
      chaos: s.chaos,
      compressionRate: s.rates.compression,
      dropoutRate: s.rates.dropout,
    });
    f.rng = Rng.restore(s.rng);
    f.active = s.active.map((a) => ({ ...a }));
    f.counter = s.counter;
    f.lastReading = s.lastReading;
    return f;
  }
}

/** 0 to 1 over `rise` minutes from the start, 1 until the end, back to 0 over `fall` minutes after it. */
export function trapezoid(
  t: number,
  start: number,
  end: number,
  rise: number,
  fall: number,
): number {
  if (t < start || t >= end + fall) return 0.0;
  if (t < start + rise) return (t - start) / rise;
  return t < end ? 1.0 : 1.0 - (t - end) / fall;
}
