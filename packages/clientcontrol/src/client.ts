/**
 * A client of AndroidAPS's client control: pairs by PIN or setup code, finishes the key
 * exchange, and sends signed commands, waiting for the main phone's signed answers.
 *
 * It talks to Nightscout only through `SettingsTransport` (read, write and list documents of
 * the `settings` collection) and keeps its pairing in a `PairingStore`. It reads answers by
 * fetching the answer documents while it waits for them, so it needs no websocket of its own;
 * the main phone hears the commands through its own websocket to Nightscout.
 */
import {
  deriveKeys,
  gcmOpen,
  hmacHex,
  newKeyPair,
  pinKey,
  sharedSecret,
  signatureMatches,
} from './crypto.js';
import {
  ackText,
  DOC,
  DOC_COMMON,
  envelopeText,
  keyExchangeText,
  messageText,
  parseAck,
  parseKeyExchange,
  parseOffer,
  parsePairingPayload,
  parsePreview,
  parseSetupCode,
  PROTOCOL_VERSION,
  type AckEnvelope,
  type BatchAction,
  type BolusPreview,
  type Doc,
  type Message,
  type PairingPayload,
  type SignedEnvelope,
} from './protocol.js';

export interface SettingsTransport {
  /** Create or overwrite a settings document. */
  put(identifier: string, doc: Doc): Promise<void>;
  /** A settings document, or undefined when there is none. */
  get(identifier: string): Promise<Doc | undefined>;
  /** Up to `limit` settings documents. */
  list(limit: number): Promise<Doc[]>;
}

/** What the client keeps between runs. The secrets make this as sensitive as a password. */
export interface Pairing {
  clientId: string;
  masterInstallId: string;
  role: string | null;
  name: string | null;
  secretHex: string;
  /** The secret before the key exchange, kept until the main phone signs with the new one. */
  previousSecretHex: string | null;
  counterSent: number;
  pairedAt: number;
  /** A key exchange the client started and has no answer for yet. */
  exchange: { privateKeyHex: string; publicKeyB64: string; startedAt: number } | null;
  /** Set once an answer signed with the lasting secret came back. */
  confirmed: boolean;
  /** A Nightscout token the main phone handed over for this client, if any. */
  nightscoutToken: string | null;
}

export interface PairingStore {
  read(): Promise<Pairing | undefined>;
  write(p: Pairing | undefined): Promise<void>;
}

export class ClientControlError extends Error {
  constructor(
    message: string,
    readonly code: 'NotPaired' | 'WrongPin' | 'Ambiguous' | 'Expired' | 'NoKeyExchange' | 'Busy',
  ) {
    super(message);
  }
}

/** How a command ended, from the client's side. */
export interface CommandResult {
  counter: number;
  type: string;
  /** Ok, Failed or Expired from the main phone; Unconfirmed when no answer came in time. */
  status: AckEnvelope['status'] | 'Unconfirmed' | 'Sent';
  reason?: string;
  /** The ack's payload: a preview, a pong, or an error text. */
  payload?: string;
  acks: AckEnvelope[];
  sentAt: number;
  answeredAt?: number;
}

export interface ClientOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** How often to fetch the answer document while waiting, ms. */
  pollMs?: number;
  /** How long to wait for the key-exchange answer, ms. */
  keyWaitMs?: number;
  /** PBKDF2 rounds for opening an offer; the protocol's 200 000 unless a test lowers it. */
  pinRounds?: number;
  /** Checks a token handed over in the key exchange; it is kept only if this says yes. */
  acceptToken?: (token: string) => Promise<boolean>;
}

/** Validity of a command, ms: most expire after 8 s; one that drives the pump at once, 60 s. */
export const VALIDITY = {
  ping: 10_000,
  command: 8_000,
  pumpDirect: 60_000,
  fireAndForget: 5 * 60_000,
} as const;

/** After the expiry, how long to keep waiting for the answer before the last look. */
const ANSWER_GRACE_MS = 2_000;
/** A new hello only when the last key exchange has had no answer for this long. */
const HELLO_RETRY_MS = 10 * 60_000;

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ClientControl {
  private pairing: Pairing | undefined;
  private loaded = false;
  private busy = false;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly pollMs: number;
  private readonly keyWaitMs: number;
  private readonly pinRounds: number | undefined;
  private readonly acceptToken: ((token: string) => Promise<boolean>) | undefined;
  lastResult: CommandResult | undefined;

  constructor(
    private readonly transport: SettingsTransport,
    private readonly store: PairingStore,
    opts: ClientOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? defaultSleep;
    this.pollMs = opts.pollMs ?? 1_000;
    this.keyWaitMs = opts.keyWaitMs ?? 60_000;
    this.pinRounds = opts.pinRounds;
    this.acceptToken = opts.acceptToken;
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.pairing = await this.store.read();
    this.loaded = true;
  }

  /** The pairing, without its secrets. */
  get state() {
    const p = this.pairing;
    if (p === undefined) return { paired: false as const };
    return {
      paired: true as const,
      clientId: p.clientId,
      masterInstallId: p.masterInstallId,
      role: p.role ?? 'Admin',
      name: p.name,
      pairedAt: p.pairedAt,
      /** The lasting secret is in use (answered, and confirmed by the main phone). */
      keyExchanged: p.exchange === null && (p.previousSecretHex !== null || p.confirmed),
      confirmed: p.confirmed,
      waitingForKeyExchange: p.exchange !== null,
      handedToken: p.nightscoutToken !== null,
      commandsSent: p.counterSent,
    };
  }

  get nightscoutToken(): string | undefined {
    return this.pairing?.nightscoutToken ?? undefined;
  }

  async unpair(): Promise<void> {
    this.pairing = undefined;
    await this.store.write(undefined);
  }

  // ------------------------------------------------------------ pairing

  /** Finds the one offer the PIN opens and pairs with it. */
  async pairWithPin(pin: string): Promise<CommandResult> {
    const clean = pin.replace(/\s+/g, '');
    if (!/^\d{4,12}$/.test(clean)) throw new ClientControlError('the PIN is digits', 'WrongPin');
    const now = this.now();
    const docs = await this.transport.list(500);
    const opened: PairingPayload[] = [];
    for (const doc of docs) {
      const id = typeof doc['identifier'] === 'string' ? doc['identifier'] : '';
      if (!id.startsWith(DOC.offerPrefix)) continue;
      const offer = parseOffer(doc);
      if (offer === undefined || offer.expiresAt < now) continue;
      const key = await pinKey(clean, Buffer.from(offer.kdfSaltB64, 'base64'), this.pinRounds);
      const plain = gcmOpen(
        key,
        Buffer.from(offer.ivB64, 'base64'),
        Buffer.from(offer.wrappedB64, 'base64'),
      );
      if (plain === undefined) continue;
      let payload: PairingPayload | undefined;
      try {
        payload = parsePairingPayload(JSON.parse(plain.toString('utf8')));
      } catch {
        payload = undefined;
      }
      if (payload !== undefined && payload.clientId === offer.clientId) opened.push(payload);
    }
    if (opened.length === 0) {
      throw new ClientControlError(
        'no open offer matches this PIN: check it, and pair within 2 minutes of adding the client',
        'WrongPin',
      );
    }
    if (opened.length > 1) {
      throw new ClientControlError('more than one offer opens with this PIN', 'Ambiguous');
    }
    return this.pairWith(opened[0] as PairingPayload);
  }

  /** Pairs with the setup code's JSON text (what the main phone's QR code holds). */
  async pairWithSetupCode(
    text: string,
  ): Promise<{ result: CommandResult; url: string; token: string }> {
    const code = parseSetupCode(text);
    if (code.pairing === undefined) {
      throw new ClientControlError(
        'this setup code gives Nightscout access only: choose a pairing method on the phone',
        'NotPaired',
      );
    }
    const result = await this.pairWith(code.pairing, code.token);
    return { result, url: code.url, token: code.token };
  }

  private async pairWith(payload: PairingPayload, token?: string): Promise<CommandResult> {
    if (payload.expiresAt < this.now()) {
      throw new ClientControlError('the pairing window has ended: add the client again', 'Expired');
    }
    this.pairing = {
      clientId: payload.clientId,
      masterInstallId: payload.masterInstallId,
      role: payload.role,
      name: payload.name ?? null,
      secretHex: payload.secretHex,
      previousSecretHex: null,
      counterSent: 0,
      pairedAt: this.now(),
      exchange: null,
      confirmed: false,
      nightscoutToken: token ?? null,
    };
    await this.store.write(this.pairing);
    await this.hello();
    await this.awaitKeyExchange();
    return this.ping();
  }

  /** Sends a hello with a fresh public key, starting a key exchange. */
  async hello(): Promise<void> {
    const p = this.requirePairing();
    const keys = newKeyPair();
    p.exchange = {
      privateKeyHex: keys.privateKey.toString('hex'),
      publicKeyB64: keys.publicKey.toString('base64'),
      startedAt: this.now(),
    };
    await this.store.write(p);
    await this.publish(
      { type: 'hello', protocolVersion: PROTOCOL_VERSION, publicKey: p.exchange.publicKeyB64 },
      false,
      VALIDITY.fireAndForget,
      DOC.hello(p.clientId),
    );
  }

  /** Waits for the key-exchange answer and takes the lasting secret from it. */
  async awaitKeyExchange(): Promise<void> {
    const until = this.now() + this.keyWaitMs;
    for (;;) {
      if (await this.checkKeyExchange()) return;
      if (this.now() >= until) {
        throw new ClientControlError(
          'AndroidAPS did not answer the pairing: is "allow client control" on and its Nightscout websocket connected?',
          'NoKeyExchange',
        );
      }
      await this.sleep(this.pollMs);
    }
  }

  /** Reads the key-exchange answer once; true when the exchange is done (or none is open). */
  async checkKeyExchange(): Promise<boolean> {
    const p = this.requirePairing();
    const ex = p.exchange;
    if (ex === null) return true;
    const doc = await this.transport.get(DOC.key(p.clientId));
    const k = doc === undefined ? undefined : parseKeyExchange(doc);
    if (k === undefined || k.clientId !== p.clientId || k.clientPublicKey !== ex.publicKeyB64) {
      return false;
    }
    const oldSecret = Buffer.from(p.secretHex, 'hex');
    if (!signatureMatches(oldSecret, keyExchangeText(k), k.signature)) return false;
    const shared = sharedSecret(
      Buffer.from(ex.privateKeyHex, 'hex'),
      Buffer.from(k.masterPublicKey, 'base64'),
    );
    const { secret, tokenKey } = deriveKeys(
      shared,
      oldSecret,
      p.clientId,
      k.clientPublicKey,
      k.masterPublicKey,
    );
    p.previousSecretHex = p.secretHex;
    p.secretHex = secret.toString('hex');
    p.exchange = null;
    p.confirmed = false;
    if (k.tokenIv !== undefined && k.token !== undefined) {
      const plain = gcmOpen(
        tokenKey,
        Buffer.from(k.tokenIv, 'base64'),
        Buffer.from(k.token, 'base64'),
      );
      const token = plain?.toString('utf8');
      if (token !== undefined && token !== '' && (await (this.acceptToken?.(token) ?? true))) {
        p.nightscoutToken = token;
      }
    }
    await this.store.write(p);
    return true;
  }

  // ------------------------------------------------------------ commands

  ping(): Promise<CommandResult> {
    return this.roundTrip({ type: 'ping' }, VALIDITY.ping);
  }

  /** Asks the main phone to prepare actions; its answer is a preview to commit. */
  prepareBatch(actions: BatchAction[]): Promise<CommandResult> {
    return this.roundTrip({ type: 'batch_prepare', actions }, VALIDITY.command);
  }

  /** The main phone's bolus wizard on its own glucose, carbs and insulin on board. */
  prepareWizard(w: WizardInput): Promise<CommandResult> {
    return this.roundTrip(
      {
        type: 'wizard_prepare',
        bg: w.bg ?? 0,
        carbs: Math.round(w.carbs),
        percentage: w.percentage ?? 100,
        directCorrection: w.directCorrection ?? 0,
        carbTime: w.carbTime ?? 0,
        useBg: w.useBg ?? true,
        useCob: w.useCob ?? true,
        useIob: w.useIob ?? true,
        useTt: w.useTt ?? true,
        useTrend: w.useTrend ?? false,
        alarm: false,
        notes: w.notes ?? '',
        eCarbsGrams: 0,
        eCarbsDelayMinutes: 0,
        eCarbsDurationHours: 0,
      },
      VALIDITY.command,
    );
  }

  /** Carries out a prepared command, once. */
  commit(bolusId: number, pumpDirect = false): Promise<CommandResult> {
    return this.roundTrip(
      { type: 'bolus_commit', bolusId, asAdvisor: false, correctionU: 0 },
      pumpDirect ? VALIDITY.pumpDirect : VALIDITY.command,
    );
  }

  /** Stops a bolus being delivered. No answer comes back. */
  stopBolus(): Promise<CommandResult> {
    return this.publish({ type: 'stop_bolus' }, false, VALIDITY.fireAndForget);
  }

  /** Clears the main phone's bolus-failed alarm. No answer comes back. */
  dismissAlarm(): Promise<CommandResult> {
    return this.publish({ type: 'dismiss_alarm' }, false, VALIDITY.fireAndForget);
  }

  /** Prepare, then commit what the main phone prepared. Stops after the prepare if asked. */
  async prepareAndCommit(
    prepare: () => Promise<CommandResult>,
    opts: { previewOnly?: boolean; pumpDirect?: boolean } = {},
  ): Promise<{ prepare: CommandResult; preview?: BolusPreview; commit?: CommandResult }> {
    const prep = await prepare();
    const preview = prep.status === 'Ok' ? parsePreview(prep.payload) : undefined;
    if (preview === undefined || opts.previewOnly === true) {
      return { prepare: prep, ...(preview !== undefined ? { preview } : {}) };
    }
    const commit = await this.commit(preview.bolusId, opts.pumpDirect ?? false);
    return { prepare: prep, preview, commit };
  }

  // ------------------------------------------------------------ envelopes

  private requirePairing(): Pairing {
    if (this.pairing === undefined) {
      throw new ClientControlError('not paired with AndroidAPS', 'NotPaired');
    }
    return this.pairing;
  }

  private async envelope(m: Message, wantsAck: boolean, validity: number): Promise<SignedEnvelope> {
    const p = this.requirePairing();
    // The counter is stored before the command leaves, so a crash can never reuse one.
    p.counterSent += 1;
    await this.store.write(p);
    const timestamp = this.now();
    const unsigned = {
      clientId: p.clientId,
      counter: p.counterSent,
      timestamp,
      type: m.type,
      payload: messageText(m),
      validUntil: timestamp + validity,
      wantsAck,
    };
    return {
      ...unsigned,
      signature: hmacHex(Buffer.from(p.secretHex, 'hex'), envelopeText(unsigned)),
    };
  }

  private async publish(
    m: Message,
    wantsAck: boolean,
    validity: number,
    identifier?: string,
  ): Promise<CommandResult> {
    const env = await this.envelope(m, wantsAck, validity);
    const p = this.requirePairing();
    await this.transport.put(identifier ?? DOC.command(m.type, p.clientId), {
      identifier: identifier ?? DOC.command(m.type, p.clientId),
      ...DOC_COMMON,
      envelope: env,
    });
    const result: CommandResult = {
      counter: env.counter,
      type: m.type,
      status: 'Sent',
      acks: [],
      sentAt: env.timestamp,
    };
    this.lastResult = result;
    return result;
  }

  /** Sends a command that wants an answer and waits for it. One at a time. */
  private async roundTrip(m: Message, validity: number): Promise<CommandResult> {
    if (this.busy) throw new ClientControlError('another command is still waiting', 'Busy');
    this.busy = true;
    try {
      const sent = await this.publish(m, true, validity);
      const validUntil = sent.sentAt + validity;
      const result = await this.awaitAnswer(sent, validUntil + ANSWER_GRACE_MS);
      this.lastResult = result;
      return result;
    } finally {
      this.busy = false;
    }
  }

  private async awaitAnswer(sent: CommandResult, deadline: number): Promise<CommandResult> {
    const acks: AckEnvelope[] = [];
    let last = false;
    for (;;) {
      const ack = await this.readAck(sent.counter);
      if (ack !== undefined && !acks.some((a) => a.signature === ack.signature)) acks.push(ack);
      if (ack !== undefined && !(ack.phase === 'Executing' && ack.status === 'Pending')) {
        return {
          ...sent,
          status: ack.status === 'Pending' ? 'Unconfirmed' : ack.status,
          ...(ack.reason !== undefined ? { reason: ack.reason } : {}),
          ...(ack.payload !== undefined ? { payload: ack.payload } : {}),
          acks,
          answeredAt: ack.timestamp,
        };
      }
      if (last) break;
      if (this.now() >= deadline) {
        last = true; // one last look, then give up
        continue;
      }
      await this.sleep(this.pollMs);
    }
    return { ...sent, status: 'Unconfirmed', reason: 'NoReply', acks };
  }

  /** The newest answer, if it is a verified answer to this command. */
  private async readAck(counter: number): Promise<AckEnvelope | undefined> {
    const p = this.requirePairing();
    const doc = await this.transport.get(DOC.ack(p.clientId));
    const ack = doc === undefined ? undefined : parseAck(doc);
    if (ack === undefined || ack.clientId !== p.clientId || ack.commandCounter !== counter) {
      return undefined;
    }
    const text = ackText(ack);
    if (signatureMatches(Buffer.from(p.secretHex, 'hex'), text, ack.signature)) {
      if (!p.confirmed || p.previousSecretHex !== null) {
        // The main phone now signs with the lasting secret: the old one is done with.
        p.confirmed = true;
        p.previousSecretHex = null;
        await this.store.write(p);
      }
      return ack;
    }
    if (
      p.previousSecretHex !== null &&
      signatureMatches(Buffer.from(p.previousSecretHex, 'hex'), text, ack.signature)
    ) {
      return ack;
    }
    return undefined;
  }

  /** Starts a new key exchange if the last one never got an answer. */
  async retryHelloIfStale(): Promise<boolean> {
    const p = this.pairing;
    if (
      p?.exchange === undefined ||
      p.exchange === null ||
      this.now() - p.exchange.startedAt < HELLO_RETRY_MS
    )
      return false;
    await this.hello();
    return true;
  }
}

export interface WizardInput {
  carbs: number;
  bg?: number;
  percentage?: number;
  directCorrection?: number;
  carbTime?: number;
  useBg?: boolean;
  useCob?: boolean;
  useIob?: boolean;
  useTt?: boolean;
  useTrend?: boolean;
  notes?: string;
}
