/**
 * Phantom's runtime settings: what the UI's Settings panel edits and
 * GET/PUT /api/settings reads and changes. Saved to /config/settings.json.
 * (Connection details, such as the Nightscout URL and token, are environment
 * variables, not settings.)
 */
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
    /** The `device` field on uploaded readings. */
    deviceName: string;
  };
  /**
   * The patient model's own settings (insulin resistance strength, chaos level,
   * disturbance rates ...). Shape set by the model spec; empty until the model lands.
   */
  model: Record<string, number | string | boolean>;
}

export const DEFAULT_SETTINGS: Settings = {
  simulation: { running: false, seed: 1 },
  nightscout: { upload: true, readBack: true, deviceName: 'Phantom' },
  model: {},
};

export class SettingsError extends Error {}

type Patch = Record<string, unknown>;

function isObject(v: unknown): v is Patch {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Applies a partial update. Only known keys of the right type are accepted, so a
 * typo is an error rather than silently ignored.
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
        for (const [k, v] of Object.entries(value)) {
          if (!['number', 'string', 'boolean'].includes(typeof v))
            throw new SettingsError(`bad model.${k}`);
          next.model[k] = v as number | string | boolean;
        }
        break;
      default:
        throw new SettingsError(`unknown settings section "${section}"`);
    }
  }
  return next;
}

/** Fills anything missing in a saved file from the defaults (older files, new keys). */
export function withDefaults(saved: Partial<Settings> | undefined): Settings {
  return {
    simulation: { ...DEFAULT_SETTINGS.simulation, ...saved?.simulation },
    nightscout: { ...DEFAULT_SETTINGS.nightscout, ...saved?.nightscout },
    model: { ...saved?.model },
  };
}
