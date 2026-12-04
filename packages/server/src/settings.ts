/**
 * Phantom's runtime settings: what the UI edits and GET/PUT /api/settings reads and changes.
 * Saved to /config/settings.json. (Connection details, such as the Nightscout URL and token,
 * are environment variables, not settings.)
 */
import {
  DISTURBANCE_KINDS,
  DRIFT,
  INSULINS,
  PER_DOSE,
  isCarbKind,
  isLevel,
  isPatternClass,
  isPresetName,
  type InsulinType,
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
}

export const DEFAULT_MODEL: ModelSettings = {
  preset: 'adult-average',
  weight: 70,
  basal: 0.8,
  isf: 50,
  cr: 10,
  insulin: 'rapid',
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

export const DEFAULT_SETTINGS: Settings = {
  simulation: { running: false, seed: 1 },
  nightscout: { upload: true, readBack: true, deviceName: 'Dexcom G6' },
  model: DEFAULT_MODEL,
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
  return {
    simulation: { ...DEFAULT_SETTINGS.simulation, ...saved?.simulation },
    nightscout: { ...DEFAULT_SETTINGS.nightscout, ...saved?.nightscout },
    model,
  };
}
