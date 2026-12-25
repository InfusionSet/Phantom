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
  /** A button or API call, the body by itself, or the daily-life plan. */
  source: 'user' | 'random' | 'life';
  applied: boolean;
  modelId?: string;
  nightscoutId?: string;
  /** The eventType it went to Nightscout as. */
  nightscoutType?: string;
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
  /** The loop's own words for its last decision. */
  reason?: string | null;
  enactedRate?: number | null;
  enactedSmb?: number | null;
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
  doseEffects: boolean;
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

export interface LifeMeal {
  time: string;
  grams: number;
}

/** The daily-life mode's settings (docs/api.md, Daily life). */
export interface LifeSettings {
  enabled: boolean;
  wake: string;
  bed: string;
  weekendLater: number;
  breakfast: LifeMeal;
  lunch: LifeMeal;
  dinner: LifeMeal;
  timeSpread: number;
  sizeSpread: number;
  snacksPerDay: number;
  exercisePerWeek: number;
  missedRate: number;
  lateRate: number;
  misjudgeRate: number;
  hiddenSnackRate: number;
  stressDayRate: number;
  illnessRate: number;
  notes: boolean;
}

export interface Settings {
  simulation: { running: boolean; seed: number };
  nightscout: { upload: boolean; readBack: boolean; deviceName: string };
  model: ModelSettings;
  life: LifeSettings;
}

/** One step of a day's plan, from GET /api/life. */
export interface LifeStepView {
  id: string;
  at: number;
  kind: 'wake' | 'sleep' | 'eat' | 'entry' | 'exercise' | 'stress' | 'illness';
  label: string;
  status: 'planned' | 'done' | 'skipped' | 'cancelled';
  reason?: string;
  eventId?: string;
  meal?: string;
  grams?: number;
  type?: string;
  entry?: 'on-time' | 'late' | 'never';
  entered?: number;
  delay?: number;
  activity?: string;
  minutes?: number;
  intensity?: string;
  hours?: number;
  severity?: number;
}

export interface LifeDayView {
  date: string;
  weekend: boolean;
  steps: LifeStepView[];
}

export interface LifeView {
  enabled: boolean;
  now: number;
  today: LifeDayView | null;
  /** Yesterday's plan, while a step of it (a bedtime after midnight) is still to come. */
  earlier: LifeDayView[];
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
      /** Applies only when another parameter has this value. */
      when?: { param: string; value: string };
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

/** GET /api/variability: what the body's own variability is doing now. */
export interface Variability {
  level: string;
  deterministic: boolean;
  seed: number;
  drift: number;
  chaos: number;
  pattern: string;
  /** Insulin sensitivity factor for each hour of the day, 0 to 23. Null in test mode. */
  patternCurve: number[] | null;
  dawnTonight: number;
  walks: { hour: number; day: number };
  sensitivityNow: number;
  site: number;
  nextSiteChange: number | null;
  kinds: Record<
    string,
    {
      rate: number;
      minutes?: [number, number];
      severity?: [number, number];
      grams?: [number, number];
    }
  >;
}

/** GET /api/patient: the presets, any warnings from fitting the patient, and when it started. */
export interface PatientInfo {
  presets: Record<string, { weight: number; basal: number; isf: number; cr: number }>;
  flags: string[];
  startedAt: number | null;
}

export interface Info {
  name: string;
  version: string;
  modelVersion: string;
  modelReady: boolean;
  config: { nightscoutUrl?: string | null; timeZone?: string; password?: string };
}

/** GET /api/nightscout/seed: whether filling in history is worth offering. */
export interface SeedOffer {
  offer: boolean;
  reason?: string | null;
  /** Time of Nightscout's earliest real reading, null when it has none. */
  earliestEntry?: number | null;
  /** Days from that reading to now. */
  entryDays?: number | null;
  suggestedDays?: number | null;
  /** Nightscout holds readings Phantom filled in. */
  seeded?: boolean;
  /** Seeding is refused while Phantom has no password. */
  passwordSet?: boolean;
}

/** GET /api/nightscout/seed/status: how the filling in is going, or went. */
export interface SeedStatus {
  running: boolean;
  done: number;
  total: number;
  /** While running: why a batch is being retried. Stopped: why. */
  error?: string | null;
  state?: 'idle' | 'running' | 'done' | 'error';
  days?: number | null;
  /** Times of the first and last reading filled in. */
  from?: number | null;
  to?: number | null;
  stats?: { count: number; mean: number; inRange: number } | null;
}

/** The server wants its password (PHANTOM_PASSWORD). */
export class AuthNeeded extends Error {}

/** The server has no such route (a Phantom older or newer than this page). */
export class NotFound extends Error {}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { 'content-type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  const text = await res.text();
  let data: unknown;
  try {
    data = text === '' ? undefined : JSON.parse(text);
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | undefined)?.error ?? `HTTP ${res.status}`;
    if (res.status === 401) throw new AuthNeeded(msg);
    if (res.status === 404) throw new NotFound(msg);
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  state: () => call<State>('GET', '/api/state'),
  info: () => call<Info>('GET', '/api/info'),
  auth: () => call<{ required: boolean; ok: boolean }>('GET', '/api/auth'),
  logout: () => call<unknown>('POST', '/api/logout'),
  history: (hours: number) => call<History>('GET', `/api/history?hours=${hours}`),
  settings: () => call<Settings>('GET', '/api/settings'),
  saveSettings: (patch: unknown) => call<Settings>('PUT', '/api/settings', patch),
  variability: () => call<Variability>('GET', '/api/variability'),
  patient: () => call<PatientInfo>('GET', '/api/patient'),
  seedOffer: () => call<SeedOffer>('GET', '/api/nightscout/seed'),
  seedStart: (days: number) => call<SeedStatus>('POST', '/api/nightscout/seed', { days }),
  seedStatus: () => call<SeedStatus>('GET', '/api/nightscout/seed/status'),
  seedRemove: () => call<{ removed?: number }>('DELETE', '/api/nightscout/seed'),
  actions: () => call<ActionSpec[]>('GET', '/api/actions'),
  life: () => call<LifeView>('GET', '/api/life'),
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
