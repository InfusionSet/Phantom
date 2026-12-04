/** Types and calls for Phantom's REST API (see docs/api.md). */

export interface Reading {
  date: number;
  sgv: number;
  direction: string;
  plasma?: number;
}

export interface PhantomEvent {
  id: string;
  kind: string;
  label: string;
  at: number;
  params: Record<string, number | string>;
  announced: boolean;
  source: 'user' | 'random';
  applied: boolean;
  modelId?: string;
  nightscoutId?: string;
  nightscoutError?: string;
}

/** The patient's truth, from GET /api/state. */
export interface PatientNow {
  at: number;
  plasma: number;
  interstitial: number;
  sensor: number | null;
  insulin: {
    source: 'loop' | 'manual';
    scheduleFrom: string;
    basalNow: number;
    depotUnits: number;
    plasmaMuPerL: number;
  };
  carbs: { inGutGrams: number; absorbingGramsPerMinute: number };
  modifiers: {
    sensitivity: number;
    liver: number;
    extraUptake: number;
    absorbed: number;
    site: number;
  };
  drift: {
    pattern: string;
    patternNow: number;
    dawnTonight: number;
    dawnNow: number;
    walkHour: number;
    walkDay: number;
  };
  deterministic: boolean;
}

export interface InForce {
  id: string;
  kind: string;
  source: 'body' | 'hand';
  start: number;
  end: number;
  severity?: number;
  factor?: number;
  magnitude?: number;
}

export interface Disturbances {
  active: InForce[];
  recent: {
    id: string;
    kind: string;
    source: string;
    at: number;
    amount: number;
    severity: number;
  }[];
}

export interface LoopTreatment {
  identifier: string;
  eventType?: string;
  date?: number;
  created_at?: string;
  insulin?: number;
  carbs?: number;
  rate?: number;
  duration?: number;
  isSMB?: boolean;
  app?: string;
}

export interface LoopStatus {
  date: number;
  iob: number | null;
  cob: number | null;
  eventualBG: number | null;
}

export interface History {
  from: number;
  to: number;
  readings: Reading[];
  events: PhantomEvent[];
  loop: { treatments: LoopTreatment[]; devicestatus: LoopStatus[] };
}

export interface LinkStatus {
  configured: boolean;
  permissions: Record<string, string> | null;
  serverVersion: string | null;
  lastCheckAt: number | null;
  lastUploadAt: number | null;
  lastPullAt: number | null;
  lastError: { at: number; message: string } | null;
  queued: number;
  treatments: number;
  devicestatus: number;
  profileAt: number | null;
}

export interface State {
  now: number;
  running: boolean;
  modelReady: boolean;
  deterministic: boolean;
  lastTickAt: number | null;
  latest: Reading | null;
  patient: PatientNow | null;
  nightscout: LinkStatus;
}

export interface ModelSettings {
  preset: string;
  weight: number;
  basal: number;
  isf: number;
  cr: number;
  insulin: string;
  level: string;
  drift: number | null;
  chaos: number | null;
  pattern: string;
  sources: Record<string, number | [number, number]>;
  deterministic: boolean;
  insulinSource: 'loop' | 'manual';
  manualBasal: number | null;
  sensorSd: number;
}

export interface Settings {
  simulation: { running: boolean; seed: number };
  nightscout: { upload: boolean; readBack: boolean; deviceName: string };
  model: ModelSettings;
}

export type ParamSpec =
  | {
      name: string;
      label: string;
      type: 'number';
      unit?: string;
      min: number;
      max: number;
      step?: number;
      /** Absent for an optional size the patient draws. */
      default?: number;
      optional?: boolean;
    }
  | {
      name: string;
      label: string;
      type: 'select';
      options: { value: string; label: string }[];
      default: string;
    };

export interface ActionSpec {
  kind: string;
  label: string;
  group: string;
  description: string;
  params: ParamSpec[];
  announced: boolean;
}

/** The server wants its password (PHANTOM_PASSWORD). */
export class AuthNeeded extends Error {}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { 'content-type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  const text = await res.text();
  const data = (text === '' ? undefined : JSON.parse(text)) as unknown;
  if (!res.ok) {
    const msg = (data as { error?: string } | undefined)?.error ?? `HTTP ${res.status}`;
    if (res.status === 401) throw new AuthNeeded(msg);
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  state: () => call<State>('GET', '/api/state'),
  history: (hours: number) => call<History>('GET', `/api/history?hours=${hours}`),
  settings: () => call<Settings>('GET', '/api/settings'),
  saveSettings: (patch: unknown) => call<Settings>('PUT', '/api/settings', patch),
  actions: () => call<ActionSpec[]>('GET', '/api/actions'),
  act: (kind: string, params: Record<string, number | string>) =>
    call<PhantomEvent>('POST', `/api/actions/${encodeURIComponent(kind)}`, { params }),
  start: () => call<Settings>('POST', '/api/simulation/start'),
  pause: () => call<Settings>('POST', '/api/simulation/pause'),
  reset: () => call<{ ok: boolean }>('POST', '/api/simulation/reset'),
  checkNightscout: () => call<LinkStatus>('POST', '/api/nightscout/check'),
  disturbances: () => call<Disturbances>('GET', '/api/disturbances'),
  cancel: (id: string) =>
    call<{ ok: boolean }>('POST', `/api/disturbances/cancel?id=${encodeURIComponent(id)}`),
};
