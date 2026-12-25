/**
 * Phantom's runtime settings: what the UI edits and GET/PUT /api/settings reads and changes.
 * Saved to /config/settings.json. (Connection details, such as the Nightscout URL and token,
 * are environment variables, not settings.)
 */
import {
  DEFAULT_LIFE,
  DISTURBANCE_KINDS,
  DRIFT,
  INSULINS,
  PER_DOSE,
  isCarbKind,
  isLevel,
  isPatternClass,
  isPresetName,
  type InsulinType,
  type LifeOptions,
  type Level,
  type PatternClass,
  type PresetName,
  type SourceValue,
  type Sources,
} from '@phantom/model';

export interface ModelSettings {
  /** A built-in patient, or 'custom' for the clinical values below. */
  preset: PresetName | 'custom';
  /** The clinical values a custom patient is fitted to. */
  weight: number;
  basal: number;
  isf: number;
  cr: number;
  insulin: InsulinType;
  /**
   * Large doses and large meals act later and longer (model spec §5.5, §5.6, §6.4): insulin
   * absorption that slows with the depot, the fast route of the faster insulins, and a ceiling
   * on gut absorption. Off: the published model, every dose and meal at the same speed.
   */
  doseEffects: boolean;
  /** Both strengths of the body's own variability at once. */
  level: Level;
  /** Override the level's drift (0–2) or chaos (0 upward); null keeps the level's. */
  drift: number | null;
  chaos: number | null;
  /** The daily pattern class, or drawn from the seed. */
  pattern: PatternClass | 'draw';
  /** Single settings over the level, by their names in the model spec. */
  sources: Sources;
  /** The deterministic test mode: no drift, no disturbances, no sensor noise. */
  deterministic: boolean;
  /** Insulin from the loop's Nightscout records, or a basal set here. */
  insulinSource: 'loop' | 'manual';
  /** The basal in manual mode, U/h; null for the patient's own. */
  manualBasal: number | null;
  /** The sensor's noise SD, mg/dL. */
  sensorSd: number;
}

/** A meal of the daily-life mode: its weekday time ("HH:MM") and typical carbs. */
export interface LifeMeal {
  time: string;
  grams: number;
}

/**
 * The daily-life mode (docs/model.md §7.7): the patient eats, exercises and sleeps by itself, from
 * a plan drawn each local day from the seed, and each thing is logged, Nightscout included.
 */
export interface LifeSettings {
  enabled: boolean;
  /** Weekday waking and bed times, "HH:MM". */
  wake: string;
  bed: string;
  /** Minutes later the weekend runs. */
  weekendLater: number;
  breakfast: LifeMeal;
  lunch: LifeMeal;
  dinner: LifeMeal;
  /** Minutes a meal's time varies either way. */
  timeSpread: number;
  /** Fraction a meal's size varies either way. */
  sizeSpread: number;
  snacksPerDay: number;
  exercisePerWeek: number;
  /** Chances, 0 to 1: a meal never entered, entered late, counted wrong; a snack not entered. */
  missedRate: number;
  lateRate: number;
  misjudgeRate: number;
  hiddenSnackRate: number;
  /** Chances a day brings a stressful stretch, or starts an illness. */
  stressDayRate: number;
  illnessRate: number;
  /** Write Nightscout Notes for what the loop is not told (food not entered, waking, bed, stress, illness). */
  notes: boolean;
}

export interface Settings {
  simulation: {
    /** The scheduler only advances the patient while running. */
    running: boolean;
    /** Seed for all randomness: same seed and same inputs, same patient. */
    seed: number;
  };
  nightscout: {
    /** Send CGM readings to Nightscout. */
    upload: boolean;
    /** Read treatments, device status and the profile back from Nightscout. */
    readBack: boolean;
    /** The `device` field on uploaded readings: the sensor the loop sees. */
    deviceName: string;
  };
  model: ModelSettings;
  life: LifeSettings;
}

export const DEFAULT_MODEL: ModelSettings = {
  preset: 'adult-average',
  weight: 70,
  basal: 0.8,
  isf: 50,
  cr: 10,
  insulin: 'rapid',
  doseEffects: false,
  level: 'realistic',
  drift: null,
  chaos: null,
  pattern: 'draw',
  sources: {},
  deterministic: false,
  insulinSource: 'loop',
  manualBasal: null,
  sensorSd: 7.9,
};

/** "HH:MM" for a local minute of the day. */
export function clockText(minute: number): string {
  const m = ((Math.round(minute) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** The local minute of the day of "HH:MM" (or "H:MM"); undefined when it is not one. */
export function clockMinute(text: unknown): number | undefined {
  if (typeof text !== 'string') return undefined;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  if (m === null) return undefined;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Off by default, for a new install and an upgrade alike: it writes treatments (carbs among them)
 * into Nightscout, and nothing else in Phantom writes a treatment without being asked.
 */
export const DEFAULT_LIFE_SETTINGS: LifeSettings = {
  enabled: false,
  wake: clockText(DEFAULT_LIFE.wake),
  bed: clockText(DEFAULT_LIFE.bed),
  weekendLater: DEFAULT_LIFE.weekendLater,
  breakfast: { time: clockText(DEFAULT_LIFE.breakfast.time), grams: DEFAULT_LIFE.breakfast.grams },
  lunch: { time: clockText(DEFAULT_LIFE.lunch.time), grams: DEFAULT_LIFE.lunch.grams },
  dinner: { time: clockText(DEFAULT_LIFE.dinner.time), grams: DEFAULT_LIFE.dinner.grams },
  timeSpread: DEFAULT_LIFE.timeSpread,
  sizeSpread: DEFAULT_LIFE.sizeSpread,
  snacksPerDay: DEFAULT_LIFE.snacksPerDay,
  exercisePerWeek: DEFAULT_LIFE.exercisePerWeek,
  missedRate: DEFAULT_LIFE.missedRate,
  lateRate: DEFAULT_LIFE.lateRate,
  misjudgeRate: DEFAULT_LIFE.misjudgeRate,
  hiddenSnackRate: DEFAULT_LIFE.hiddenSnackRate,
  stressDayRate: DEFAULT_LIFE.stressDayRate,
  illnessRate: DEFAULT_LIFE.illnessRate,
  notes: true,
};

/** The model's options for a day plan, from the settings. */
export function lifeOptions(l: LifeSettings): LifeOptions {
  const t = (text: string, fallback: number): number => clockMinute(text) ?? fallback;
  const meal = (m: LifeMeal, d: { time: number; grams: number }) => ({
    time: t(m.time, d.time),
    grams: m.grams,
  });
  let bed = t(l.bed, DEFAULT_LIFE.bed);
  const wake = t(l.wake, DEFAULT_LIFE.wake);
  // A bedtime earlier in the clock than waking is after midnight.
  if (bed <= wake) bed += 1440;
  return {
    wake,
    bed,
    weekendLater: l.weekendLater,
    breakfast: meal(l.breakfast, DEFAULT_LIFE.breakfast),
    lunch: meal(l.lunch, DEFAULT_LIFE.lunch),
    dinner: meal(l.dinner, DEFAULT_LIFE.dinner),
    timeSpread: l.timeSpread,
    sizeSpread: l.sizeSpread,
    snacksPerDay: l.snacksPerDay,
    exercisePerWeek: l.exercisePerWeek,
    missedRate: l.missedRate,
    lateRate: l.lateRate,
    misjudgeRate: l.misjudgeRate,
    hiddenSnackRate: l.hiddenSnackRate,
    stressDayRate: l.stressDayRate,
    illnessRate: l.illnessRate,
  };
}

export const DEFAULT_SETTINGS: Settings = {
  simulation: { running: false, seed: 1 },
  nightscout: { upload: true, readBack: true, deviceName: 'Dexcom G6' },
  model: DEFAULT_MODEL,
  life: DEFAULT_LIFE_SETTINGS,
};

export class SettingsError extends Error {}

type Patch = Record<string, unknown>;

function isObject(v: unknown): v is Patch {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function inRange(v: unknown, lo: number, hi: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
}

/** Every single setting the variability layer takes, by its spec name. */
export const SOURCE_NAMES: ReadonlySet<string> = new Set([
  ...Object.keys(DRIFT),
  ...Object.keys(PER_DOSE),
  ...DISTURBANCE_KINDS.map((k) => `${k}_rate`),
  ...DISTURBANCE_KINDS.flatMap((k) =>
    isCarbKind(k) ? [`${k}_grams`] : [`${k}_minutes`, `${k}_severity`],
  ),
]);

function isRangeName(name: string): boolean {
  return /_(minutes|severity|grams)$/.test(name);
}

export function checkSources(v: unknown): Sources {
  if (!isObject(v)) throw new SettingsError('model.sources must be an object');
  const out: Record<string, SourceValue> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!SOURCE_NAMES.has(k)) throw new SettingsError(`unknown variability source "${k}"`);
    if (isRangeName(k)) {
      if (
        !Array.isArray(x) ||
        x.length !== 2 ||
        !inRange(x[0], 0, 1e5) ||
        !inRange(x[1], 0, 1e5) ||
        x[0] > x[1]
      ) {
        throw new SettingsError(`${k} must be a range [low, high]`);
      }
      out[k] = [x[0], x[1]];
    } else {
      if (!inRange(x, 0, 1e5)) throw new SettingsError(`${k} must be a number of 0 or more`);
      out[k] = x;
    }
  }
  return out as Sources;
}

function patchModel(next: ModelSettings, value: Patch): void {
  for (const [k, v] of Object.entries(value)) {
    const bad = (): never => {
      throw new SettingsError(`bad model.${k}`);
    };
    switch (k) {
      case 'preset':
        if (v === 'custom' || (typeof v === 'string' && isPresetName(v))) next.preset = v;
        else bad();
        break;
      case 'weight':
        if (inRange(v, 10, 250)) next.weight = v;
        else bad();
        break;
      case 'basal':
        if (inRange(v, 0.05, 10)) next.basal = v;
        else bad();
        break;
      case 'isf':
        if (inRange(v, 5, 500)) next.isf = v;
        else bad();
        break;
      case 'cr':
        if (inRange(v, 1, 100)) next.cr = v;
        else bad();
        break;
      case 'insulin':
        if (typeof v === 'string' && Object.hasOwn(INSULINS, v)) next.insulin = v as InsulinType;
        else bad();
        break;
      case 'doseEffects':
        if (typeof v === 'boolean') next.doseEffects = v;
        else bad();
        break;
      case 'level':
        if (typeof v === 'string' && isLevel(v)) next.level = v;
        else bad();
        break;
      case 'drift':
        if (v === null || inRange(v, 0, 2)) next.drift = v;
        else bad();
        break;
      case 'chaos':
        if (v === null || inRange(v, 0, 10)) next.chaos = v;
        else bad();
        break;
      case 'pattern':
        if (v === 'draw' || (typeof v === 'string' && isPatternClass(v))) next.pattern = v;
        else bad();
        break;
      case 'sources':
        next.sources = checkSources(v);
        break;
      case 'deterministic':
        if (typeof v === 'boolean') next.deterministic = v;
        else bad();
        break;
      case 'insulinSource':
        if (v === 'loop' || v === 'manual') next.insulinSource = v;
        else bad();
        break;
      case 'manualBasal':
        if (v === null || inRange(v, 0, 10)) next.manualBasal = v;
        else bad();
        break;
      case 'sensorSd':
        if (inRange(v, 0, 40)) next.sensorSd = v;
        else bad();
        break;
      default:
        throw new SettingsError(`unknown setting model.${k}`);
    }
  }
}

/** Numbers of the daily-life section: their ranges. */
const LIFE_NUMBERS: Record<string, [number, number]> = {
  weekendLater: [0, 240],
  timeSpread: [0, 120],
  sizeSpread: [0, 0.8],
  snacksPerDay: [0, 6],
  exercisePerWeek: [0, 7],
  missedRate: [0, 1],
  lateRate: [0, 1],
  misjudgeRate: [0, 1],
  hiddenSnackRate: [0, 1],
  stressDayRate: [0, 1],
  illnessRate: [0, 1],
};

function patchLife(next: LifeSettings, value: Patch): void {
  for (const [k, v] of Object.entries(value)) {
    const bad = (why = ''): never => {
      throw new SettingsError(`bad life.${k}${why}`);
    };
    if (k === 'enabled' || k === 'notes') {
      if (typeof v === 'boolean') next[k] = v;
      else bad();
    } else if (k === 'wake' || k === 'bed') {
      if (clockMinute(v) !== undefined) next[k] = clockText(clockMinute(v) as number);
      else bad(': a time "HH:MM"');
    } else if (k === 'breakfast' || k === 'lunch' || k === 'dinner') {
      if (!isObject(v)) bad(': an object { time, grams }');
      const meal = { ...next[k] };
      for (const [mk, mv] of Object.entries(v as Patch)) {
        if (mk === 'time' && clockMinute(mv) !== undefined) {
          meal.time = clockText(clockMinute(mv) as number);
        } else if (mk === 'grams' && inRange(mv, 0, 200)) meal.grams = mv;
        else throw new SettingsError(`bad life.${k}.${mk}`);
      }
      next[k] = meal;
    } else if (Object.hasOwn(LIFE_NUMBERS, k)) {
      const [lo, hi] = LIFE_NUMBERS[k] as [number, number];
      if (inRange(v, lo, hi)) (next as unknown as Record<string, number>)[k] = v;
      else bad(`: a number from ${lo} to ${hi}`);
    } else {
      throw new SettingsError(`unknown setting life.${k}`);
    }
  }
  if (next.missedRate + next.lateRate > 1) {
    throw new SettingsError('life.missedRate and life.lateRate together must be 1 or less');
  }
}

/**
 * Applies a partial update. Only known keys of the right type are accepted, so a typo is an
 * error rather than silently ignored.
 */
export function applySettingsPatch(current: Settings, patch: unknown): Settings {
  if (!isObject(patch)) throw new SettingsError('settings must be a JSON object');
  const next: Settings = structuredClone(current);

  for (const [section, value] of Object.entries(patch)) {
    if (!isObject(value)) throw new SettingsError(`"${section}" must be an object`);
    switch (section) {
      case 'simulation':
        for (const [k, v] of Object.entries(value)) {
          if (k === 'running' && typeof v === 'boolean') next.simulation.running = v;
          else if (
            k === 'seed' &&
            Number.isInteger(v) &&
            (v as number) >= 0 &&
            (v as number) < 2 ** 32
          )
            next.simulation.seed = v as number;
          else throw new SettingsError(`bad simulation.${k}`);
        }
        break;
      case 'nightscout':
        for (const [k, v] of Object.entries(value)) {
          if ((k === 'upload' || k === 'readBack') && typeof v === 'boolean')
            next.nightscout[k] = v;
          else if (k === 'deviceName' && typeof v === 'string' && v.trim() !== '' && v.length <= 64)
            next.nightscout.deviceName = v.trim();
          else throw new SettingsError(`bad nightscout.${k}`);
        }
        break;
      case 'model':
        patchModel(next.model, value);
        break;
      case 'life':
        patchLife(next.life, value);
        break;
      default:
        throw new SettingsError(`unknown settings section "${section}"`);
    }
  }
  return next;
}

/** Fills anything missing in a saved file from the defaults (older files, new keys). */
export function withDefaults(saved: Partial<Settings> | undefined): Settings {
  const model: ModelSettings = structuredClone(DEFAULT_MODEL);
  if (isObject(saved?.model)) {
    // keep what still validates; drop what an older version saved in another shape
    for (const [k, v] of Object.entries(saved.model)) {
      try {
        patchModel(model, { [k]: v });
      } catch {
        // ignored
      }
    }
  }
  const life: LifeSettings = structuredClone(DEFAULT_LIFE_SETTINGS);
  if (isObject(saved?.life)) {
    for (const [k, v] of Object.entries(saved.life)) {
      try {
        patchLife(life, { [k]: v });
      } catch {
        // ignored, as for the model
      }
    }
  }
  return {
    simulation: { ...DEFAULT_SETTINGS.simulation, ...saved?.simulation },
    nightscout: { ...DEFAULT_SETTINGS.nightscout, ...saved?.nightscout },
    model,
    life,
  };
}
