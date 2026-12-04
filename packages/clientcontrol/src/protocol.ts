/**
 * The documents and messages of AndroidAPS's client-control protocol, as described in
 * docs/aaps-client-control.md. Everything here is plain data: the identifiers, the fields, and
 * the exact text each signature covers.
 */

export const PROTOCOL_VERSION = 1;

/** Identifiers of the settings documents. */
export const DOC = {
  hello: (clientId: string) => `aaps_clientcontrol_hello_${clientId}`,
  command: (type: string, clientId: string) => `aaps_clientcontrol_cmd_${type}_${clientId}`,
  ack: (clientId: string) => `aaps_clientcontrol_ack_${clientId}`,
  progress: (clientId: string) => `aaps_clientcontrol_progress_${clientId}`,
  key: (clientId: string) => `aaps_clientcontrol_key_${clientId}`,
  offerPrefix: 'aaps_clientcontrol_offer_',
} as const;

/**
 * The fields every client-control document carries besides its payload. `date` is a fixed
 * value: Nightscout refuses a later write that changes a document's `date`, and these documents
 * are overwritten again and again.
 */
export const DOC_COMMON = {
  date: 946_684_800_001,
  utcOffset: 0,
  app: 'AAPS',
  schemaVersion: 1,
} as const;

export type Doc = Record<string, unknown>;

// ---------------------------------------------------------------- pairing

/** What a PIN opens, or the `pairing` block of a setup code. */
export interface PairingPayload {
  v: number;
  masterInstallId: string;
  clientId: string;
  /** 32 random bytes as lower-case hex: the first shared secret. */
  secretHex: string;
  /** ms since 1970 */
  expiresAt: number;
  role: string | null;
  name?: string;
}

/** The PIN-wrapped offer the main phone writes while it waits for a client. */
export interface PairingOffer {
  schemaVersion: number;
  clientId: string;
  expiresAt: number;
  kdfSaltB64: string;
  ivB64: string;
  wrappedB64: string;
}

/** The setup code (what the main phone's QR code holds), as JSON text. */
export interface SetupCode {
  type: 'aaps-client-setup';
  v: number;
  url: string;
  token: string;
  pairing?: PairingPayload;
  name?: string;
  signingKey?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function parsePairingPayload(v: unknown): PairingPayload | undefined {
  if (!isObj(v)) return undefined;
  const { masterInstallId, clientId, secretHex, expiresAt, role, name } = v;
  if (!isStr(masterInstallId) || !isStr(clientId) || !isStr(secretHex) || !isNum(expiresAt)) {
    return undefined;
  }
  if (!/^[0-9a-f]{64}$/.test(secretHex)) return undefined;
  if (!/^[A-Za-z0-9-]+$/.test(clientId)) return undefined;
  return {
    v: isNum(v['v']) ? v['v'] : 1,
    masterInstallId,
    clientId,
    secretHex,
    expiresAt,
    role: isStr(role) ? role : null,
    ...(isStr(name) ? { name } : {}),
  };
}

export function parseOffer(doc: Doc): PairingOffer | undefined {
  const o = doc['offer'];
  if (!isObj(o)) return undefined;
  const { clientId, expiresAt, kdfSaltB64, ivB64, wrappedB64 } = o;
  if (!isStr(clientId) || !isNum(expiresAt) || !isStr(kdfSaltB64) || !isStr(ivB64))
    return undefined;
  if (!isStr(wrappedB64)) return undefined;
  return {
    schemaVersion: isNum(o['schemaVersion']) ? o['schemaVersion'] : 1,
    clientId,
    expiresAt,
    kdfSaltB64,
    ivB64,
    wrappedB64,
  };
}

export class SetupCodeError extends Error {}

export function parseSetupCode(text: string): SetupCode {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new SetupCodeError('the setup code is not JSON text');
  }
  if (!isObj(v) || v['type'] !== 'aaps-client-setup') {
    throw new SetupCodeError('this is not an AndroidAPS client setup code');
  }
  if (v['v'] !== 1) throw new SetupCodeError(`setup code version ${String(v['v'])} is not known`);
  const { url, token } = v;
  if (!isStr(url) || url.trim() === '' || !isStr(token) || token.trim() === '') {
    throw new SetupCodeError('the setup code has no Nightscout address or token');
  }
  const pairing = v['pairing'] === undefined ? undefined : parsePairingPayload(v['pairing']);
  if (v['pairing'] !== undefined && pairing === undefined) {
    throw new SetupCodeError('the setup code has a pairing block that cannot be read');
  }
  return {
    type: 'aaps-client-setup',
    v: 1,
    url,
    token,
    ...(pairing !== undefined ? { pairing } : {}),
    ...(isStr(v['name']) ? { name: v['name'] } : {}),
    ...(isStr(v['signingKey']) ? { signingKey: v['signingKey'] } : {}),
  };
}

// ---------------------------------------------------------------- client to main phone

/** A message from the client, before it is signed. `type` is its wire name. */
export type Message = { type: string } & Record<string, unknown>;

export interface SignedEnvelope {
  clientId: string;
  counter: number;
  timestamp: number;
  type: string;
  /** The message's JSON text, exactly as signed. */
  payload: string;
  signature: string;
  validUntil: number;
  wantsAck: boolean;
}

/** The text an envelope's signature covers. */
export function envelopeText(e: Omit<SignedEnvelope, 'signature'>): string {
  return [e.clientId, e.counter, e.timestamp, e.validUntil, e.wantsAck, e.type, e.payload].join(
    '|',
  );
}

/** A message's JSON text, with its `type` first. */
export function messageText(m: Message): string {
  const { type, ...rest } = m;
  return JSON.stringify({ type, ...rest });
}

// ---------------------------------------------------------------- main phone to client

export type AckPhase = 'Executing' | 'Done' | 'Delivery';
export type AckStatus = 'Pending' | 'Ok' | 'Failed' | 'Expired';

export interface AckEnvelope {
  clientId: string;
  commandCounter: number;
  phase: AckPhase;
  status: AckStatus;
  reason?: string;
  payload?: string;
  timestamp: number;
  signature: string;
}

/** The text an acknowledgement's signature covers. A missing reason or payload is empty. */
export function ackText(a: Omit<AckEnvelope, 'signature'>): string {
  return [
    a.clientId,
    a.commandCounter,
    a.phase,
    a.status,
    a.reason ?? '',
    a.payload ?? '',
    a.timestamp,
  ].join('|');
}

export function parseAck(doc: Doc): AckEnvelope | undefined {
  const a = doc['ack'];
  if (!isObj(a)) return undefined;
  const { clientId, commandCounter, phase, status, reason, payload, timestamp, signature } = a;
  if (!isStr(clientId) || !isNum(commandCounter) || !isNum(timestamp) || !isStr(signature)) {
    return undefined;
  }
  if (phase !== 'Executing' && phase !== 'Done' && phase !== 'Delivery') return undefined;
  if (status !== 'Pending' && status !== 'Ok' && status !== 'Failed' && status !== 'Expired') {
    return undefined;
  }
  return {
    clientId,
    commandCounter,
    phase,
    status,
    ...(isStr(reason) ? { reason } : {}),
    ...(isStr(payload) ? { payload } : {}),
    timestamp,
    signature,
  };
}

/** The main phone's answer to the hello's key exchange. */
export interface KeyExchangeEnvelope {
  clientId: string;
  clientPublicKey: string;
  masterPublicKey: string;
  tokenIv?: string;
  token?: string;
  timestamp: number;
  signature: string;
}

export function keyExchangeText(k: Omit<KeyExchangeEnvelope, 'signature'>): string {
  return [
    k.clientId,
    k.clientPublicKey,
    k.masterPublicKey,
    k.tokenIv ?? '',
    k.token ?? '',
    k.timestamp,
  ].join('|');
}

export function parseKeyExchange(doc: Doc): KeyExchangeEnvelope | undefined {
  const k = doc['key'];
  if (!isObj(k)) return undefined;
  const { clientId, clientPublicKey, masterPublicKey, tokenIv, token, timestamp, signature } = k;
  if (!isStr(clientId) || !isStr(clientPublicKey) || !isStr(masterPublicKey)) return undefined;
  if (!isNum(timestamp) || !isStr(signature)) return undefined;
  return {
    clientId,
    clientPublicKey,
    masterPublicKey,
    ...(isStr(tokenIv) ? { tokenIv } : {}),
    ...(isStr(token) ? { token } : {}),
    timestamp,
    signature,
  };
}

/** Progress of a bolus this client started, about once a second while it delivers. */
export interface ProgressEnvelope {
  clientId: string;
  phase: 'Active' | 'Complete' | 'Cleared';
  insulin: number;
  percent: number;
  status: string;
  delivered: number;
  stopDeliveryEnabled: boolean;
  timestamp: number;
  signature: string;
}

export function parseProgress(doc: Doc): ProgressEnvelope | undefined {
  const p = doc['progress'];
  if (!isObj(p)) return undefined;
  const { clientId, phase, insulin, percent, status, delivered, stopDeliveryEnabled } = p;
  if (!isStr(clientId) || (phase !== 'Active' && phase !== 'Complete' && phase !== 'Cleared')) {
    return undefined;
  }
  if (!isNum(insulin) || !isNum(percent) || !isStr(status) || !isNum(delivered)) return undefined;
  if (typeof stopDeliveryEnabled !== 'boolean' || !isNum(p['timestamp'])) return undefined;
  if (!isStr(p['signature'])) return undefined;
  return {
    clientId,
    phase,
    insulin,
    percent,
    status,
    delivered,
    stopDeliveryEnabled,
    timestamp: p['timestamp'],
    signature: p['signature'],
  };
}

/**
 * The main phone's preview of a prepared command: the lines it would show on its own screen,
 * in its own language, and the id to commit.
 */
export interface BolusPreview {
  bolusId: number;
  lines: { role: string; text: string }[];
  advisorApplies?: boolean;
  advisorLines?: { role: string; text: string }[];
  wizardDetail?: Record<string, unknown>;
}

export function parsePreview(text: string | undefined): BolusPreview | undefined {
  if (text === undefined) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObj(v) || !isNum(v['bolusId'])) return undefined;
  const lines = (x: unknown) =>
    Array.isArray(x)
      ? x
          .filter(isObj)
          .map((l) => ({ role: isStr(l['role']) ? l['role'] : 'NORMAL', text: String(l['text']) }))
      : [];
  return {
    bolusId: v['bolusId'],
    lines: lines(v['lines']),
    ...(typeof v['advisorApplies'] === 'boolean' ? { advisorApplies: v['advisorApplies'] } : {}),
    ...(Array.isArray(v['advisorLines']) ? { advisorLines: lines(v['advisorLines']) } : {}),
    ...(isObj(v['wizardDetail']) ? { wizardDetail: v['wizardDetail'] } : {}),
  };
}

/** The ack reasons the main phone sends, and the ones this client adds when no answer came. */
export const FAILURE_REASONS = [
  'Expired',
  'NoActiveProfile',
  'SceneNotFound',
  'SceneDisabled',
  'PartialFailure',
  'ExecutionFailed',
  'Cancelled',
  'ControlDisabled',
  'NotAllowedForRole',
  'OtherToken',
  'NoAction',
  'NoPendingBolus',
  'BolusComputeFailed',
  'NoReply',
] as const;

// ---------------------------------------------------------------- batch actions

/** One action of a `batch_prepare`. Only the fields its `type` uses are sent. */
export type BatchAction =
  | {
      type: 'bolus';
      insulin?: number;
      carbs?: number;
      carbsTimeOffsetMinutes?: number;
      carbsDurationHours?: number;
      recordOnly?: boolean;
      notes?: string;
    }
  | {
      type: 'temp_target';
      reason: string;
      lowMgdl: number;
      highMgdl: number;
      durationMinutes: number;
      notes?: string;
    }
  | {
      type: 'profile_switch';
      percentage: number;
      timeShiftHours: number;
      durationMinutes: number;
      profileName?: string;
      notes?: string;
    }
  | { type: 'running_mode'; runningMode: string; durationMinutes: number }
  | { type: 'temp_basal'; rate: number; isPercent: boolean; durationMinutes: number }
  | { type: 'extended_bolus'; insulin: number; durationMinutes: number }
  | { type: 'cancel_temp_basal' }
  | { type: 'cancel_extended_bolus' }
  | {
      type: 'therapy_event';
      teType: string;
      timestamp?: number;
      notes?: string;
      durationMinutes?: number;
      glucoseMgdl?: number;
    };

/** The roles the main phone gives a client, lowest first; each may do what the ones below may. */
export const ROLES = ['ReadOnly', 'MealAssistant', 'Caregiver', 'Admin'] as const;
