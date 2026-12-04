/** Types and calls for Phantom's REST API (see docs/api.md). */

export interface Reading {
  date: number;
  sgv: number;
  direction: string;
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
  nightscoutId?: string;
  nightscoutError?: string;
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
  lastTickAt: number | null;
  latest: Reading | null;
  nightscout: LinkStatus;
}

export interface Settings {
  simulation: { running: boolean; seed: number };
  nightscout: { upload: boolean; readBack: boolean; deviceName: string };
  model: Record<string, number | string | boolean>;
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
      default: number;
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

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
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
};
