/**
 * A stand-in for the main phone's side of client control, written from the same protocol
 * description as the client, for tests. It publishes a PIN offer, answers the hello with a key
 * exchange, checks every envelope (signature, counter, clock, expiry, role) and answers in
 * signed acknowledgements. Agreement with it shows the two halves of the description fit
 * together; it says nothing about agreement with AndroidAPS itself.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  ackText,
  deriveKeys,
  DOC,
  DOC_COMMON,
  envelopeText,
  gcmSeal,
  hmacHex,
  keyExchangeText,
  newKeyPair,
  pinKey,
  sharedSecret,
  signatureMatches,
  type AckEnvelope,
  type Doc,
  type SettingsTransport,
  type SignedEnvelope,
} from '../src/index.js';

/** What the fake main phone needs from Nightscout: write, delete, and hear every write. */
export interface MasterSide {
  put(identifier: string, doc: Doc): Promise<void>;
  remove(identifier: string): void;
  onWrite(listener: (identifier: string, doc: Doc) => void): void;
}

/** Settings documents in memory; writes are handed to listeners, as Nightscout's websocket does. */
export class MemorySettings implements SettingsTransport, MasterSide {
  docs = new Map<string, Doc>();
  listeners: ((id: string, doc: Doc) => void)[] = [];
  async put(identifier: string, doc: Doc): Promise<void> {
    this.docs.set(identifier, { ...doc, identifier });
    for (const l of this.listeners) l(identifier, doc);
  }
  async get(identifier: string): Promise<Doc | undefined> {
    return this.docs.get(identifier);
  }
  async list(limit: number): Promise<Doc[]> {
    return [...this.docs.values()].slice(0, limit);
  }
  remove(identifier: string): void {
    this.docs.delete(identifier);
  }
  onWrite(listener: (identifier: string, doc: Doc) => void): void {
    this.listeners.push(listener);
  }
}

const ROLE_OF: Record<string, number> = { ReadOnly: 0, MealAssistant: 1, Caregiver: 2, Admin: 3 };

interface Client {
  secret: Buffer;
  pending: Buffer | null;
  counter: number;
  role: string | null;
  active: boolean;
  expiresAt: number;
}

export class FakeMaster {
  clients = new Map<string, Client>();
  /** Every message it accepted, decoded. */
  received: { type: string; payload: Record<string, unknown> }[] = [];
  refused: string[] = [];
  controlEnabled = true;
  /** Hand a Nightscout token over in the key exchange. */
  handToken: string | undefined;
  /** Stop answering, to test a client that hears nothing. */
  silent = false;
  private parked = new Map<number, string>();
  private nextBolusId = 1_796_400_000_000;

  constructor(
    private readonly ns: MasterSide,
    private readonly now: () => number = Date.now,
  ) {
    ns.onWrite((id, doc) => {
      if (id.startsWith('aaps_clientcontrol_hello_') || id.startsWith('aaps_clientcontrol_cmd_')) {
        void this.receive(doc);
      }
    });
  }

  /** Adds a client the PIN way: writes the wrapped offer and returns the PIN. */
  async offer(
    role: string | null = 'Caregiver',
    rounds = 1000,
  ): Promise<{ pin: string; clientId: string }> {
    const clientId = randomUUID();
    const secret = randomBytes(32);
    const expiresAt = this.now() + 120_000;
    this.clients.set(clientId, {
      secret,
      pending: null,
      counter: 0,
      role,
      active: false,
      expiresAt,
    });
    const pin = String(randomBytes(4).readUInt32BE() % 100_000_000).padStart(8, '0');
    const salt = randomBytes(16);
    const payload = {
      v: 1,
      masterInstallId: 'master-1',
      clientId,
      secretHex: secret.toString('hex'),
      expiresAt,
      role,
      name: 'Phantom',
    };
    const key = await pinKey(pin, salt, rounds);
    const { iv, sealed } = gcmSeal(key, Buffer.from(JSON.stringify(payload), 'utf8'));
    await this.ns.put(`${DOC.offerPrefix}${clientId}`, {
      ...DOC_COMMON,
      offer: {
        schemaVersion: 1,
        clientId,
        expiresAt,
        kdfSaltB64: salt.toString('base64'),
        ivB64: iv.toString('base64'),
        wrappedB64: sealed.toString('base64'),
      },
    });
    return { pin, clientId };
  }

  private async receive(doc: Doc): Promise<void> {
    if (this.silent) return;
    const env = doc['envelope'] as SignedEnvelope | undefined;
    if (env === undefined) return;
    const c = this.clients.get(env.clientId);
    if (c === undefined || (!c.active && this.now() > c.expiresAt)) {
      this.refused.push('unknown client');
      return;
    }
    const { signature, ...unsigned } = env;
    const text = envelopeText(unsigned);
    let signedWith: Buffer;
    if (signatureMatches(c.secret, text, signature)) signedWith = c.secret;
    else if (c.pending !== null && signatureMatches(c.pending, text, signature)) {
      signedWith = c.pending;
      c.secret = c.pending; // the client uses the lasting secret: promote it
      c.pending = null;
      this.ns.remove(DOC.key(env.clientId));
    } else {
      this.refused.push('signature');
      return;
    }
    if (env.counter <= c.counter) {
      this.refused.push('replay');
      return;
    }
    if (Math.abs(this.now() - env.timestamp) > 5 * 60_000) {
      this.refused.push('clock');
      return;
    }
    c.counter = env.counter;
    const payload = JSON.parse(env.payload) as Record<string, unknown>;
    if (this.now() > env.validUntil) {
      if (env.wantsAck) await this.ack(env, signedWith, 'Done', 'Expired', 'Expired');
      return;
    }
    this.received.push({ type: env.type, payload });
    if (env.type === 'hello') {
      c.active = true;
      this.ns.remove(`${DOC.offerPrefix}${env.clientId}`);
      await this.keyExchange(env.clientId, c, String(payload['publicKey']));
      return;
    }
    if (env.type === 'ping') {
      await this.ack(env, signedWith, 'Done', 'Ok', undefined, '{}');
      return;
    }
    if (!this.controlEnabled) {
      if (env.wantsAck) await this.ack(env, signedWith, 'Done', 'Failed', 'ControlDisabled');
      return;
    }
    const need = needs(env.type, payload);
    if ((c.role === null ? 3 : (ROLE_OF[c.role] ?? 0)) < need) {
      if (env.wantsAck) await this.ack(env, signedWith, 'Done', 'Failed', 'NotAllowedForRole');
      return;
    }
    if (env.wantsAck) await this.ack(env, signedWith, 'Executing', 'Pending');
    if (env.type === 'batch_prepare' || env.type === 'wizard_prepare') {
      const id = this.nextBolusId++;
      this.parked.set(id, env.clientId);
      const preview = { bolusId: id, lines: [{ role: 'NORMAL', text: `prepared ${env.type}` }] };
      await this.ack(env, signedWith, 'Done', 'Ok', undefined, JSON.stringify(preview));
    } else if (env.type === 'bolus_commit') {
      const id = Number(payload['bolusId']);
      if (this.parked.get(id) === env.clientId) {
        this.parked.delete(id);
        await this.ack(env, signedWith, 'Done', 'Ok');
      } else {
        await this.ack(env, signedWith, 'Done', 'Failed', 'NoPendingBolus');
      }
    }
  }

  private async keyExchange(clientId: string, c: Client, clientPublicKey: string): Promise<void> {
    const keys = newKeyPair();
    const masterPublicKey = keys.publicKey.toString('base64');
    const shared = sharedSecret(keys.privateKey, Buffer.from(clientPublicKey, 'base64'));
    const { secret, tokenKey } = deriveKeys(
      shared,
      c.secret,
      clientId,
      clientPublicKey,
      masterPublicKey,
    );
    c.pending = secret;
    let tokenFields = {};
    if (this.handToken !== undefined) {
      const { iv, sealed } = gcmSeal(tokenKey, Buffer.from(this.handToken, 'utf8'));
      tokenFields = { tokenIv: iv.toString('base64'), token: sealed.toString('base64') };
    }
    const unsigned = {
      clientId,
      clientPublicKey,
      masterPublicKey,
      ...tokenFields,
      timestamp: this.now(),
    };
    await this.ns.put(DOC.key(clientId), {
      ...DOC_COMMON,
      key: { ...unsigned, signature: hmacHex(c.secret, keyExchangeText(unsigned)) },
    });
  }

  private async ack(
    env: SignedEnvelope,
    secret: Buffer,
    phase: AckEnvelope['phase'],
    status: AckEnvelope['status'],
    reason?: string,
    payload?: string,
  ): Promise<void> {
    const unsigned = {
      clientId: env.clientId,
      commandCounter: env.counter,
      phase,
      status,
      ...(reason !== undefined ? { reason } : {}),
      ...(payload !== undefined ? { payload } : {}),
      timestamp: this.now(),
    };
    await this.ns.put(DOC.ack(env.clientId), {
      ...DOC_COMMON,
      ack: { ...unsigned, signature: hmacHex(secret, ackText(unsigned)) },
    });
  }
}

/** The role a message needs: 0 ReadOnly, 1 MealAssistant, 2 Caregiver, 3 Admin. */
function needs(type: string, payload: Record<string, unknown>): number {
  if (type === 'preferences_update') return 3;
  if (type.startsWith('scene_')) return 2;
  if (type === 'batch_prepare') {
    const actions = Array.isArray(payload['actions']) ? payload['actions'] : [];
    return actions.every((a) => (a as { type?: unknown }).type === 'bolus') ? 1 : 2;
  }
  return 1;
}
