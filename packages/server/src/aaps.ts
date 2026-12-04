/**
 * Commands into AndroidAPS (app plan §2.4–2.6). Each goes one of two ways:
 *
 * - **record:** a plain Nightscout treatment, which AndroidAPS takes only when its
 *   "allow client control" switch is off and the matching accept switch is on;
 * - **signed:** AndroidAPS's own client control, once Phantom is paired with it.
 *
 * `via=auto` signs when paired and writes a record otherwise. Commands that make AndroidAPS
 * deliver insulin go only the signed way, and only while PHANTOM_PASSWORD is set and delivery
 * is armed for a time.
 */
import {
  CHECKED_AGAINST,
  ClientControl,
  ClientControlError,
  SetupCodeError,
  type BatchAction,
  type BolusPreview,
  type CommandResult,
  type Doc,
  type Pairing,
  type SettingsTransport,
  type WizardInput,
} from '@phantom/clientcontrol';
import { NightscoutClient } from './nightscout.js';
import type { JsonStore } from './storage.js';

export type Via = 'auto' | 'signed' | 'record';

export class AapsError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 | 502,
  ) {
    super(message);
  }
}

/** AndroidAPS's running modes, by the names this API uses. */
export const LOOP_MODES = {
  closed: 'CLOSED_LOOP',
  open: 'OPEN_LOOP',
  lgs: 'CLOSED_LOOP_LGS',
  suspended: 'SUSPENDED_BY_USER',
  disconnected: 'DISCONNECTED_PUMP',
} as const;
export type LoopMode = keyof typeof LOOP_MODES;

/** Temp-target reasons AndroidAPS knows. */
export const TT_REASONS = ['Custom', 'Hypo', 'Activity', 'Eating Soon'] as const;

const MAX_ARM_MINUTES = 240;

export interface AapsResult {
  ok: boolean;
  via: 'signed' | 'record';
  /** The treatment written, the record way. */
  record?: Record<string, unknown>;
  /** AndroidAPS's answer to the prepare step, the signed way. */
  prepare?: CommandResult;
  preview?: BolusPreview;
  commit?: CommandResult;
  /** A fire-and-forget command or a ping. */
  sent?: CommandResult;
  /** Plain words on what happened. */
  message: string;
}

export interface AapsOptions {
  /** A Nightscout client for a token AndroidAPS handed over. */
  clientFor?: (token: string) => NightscoutClient;
  now?: () => number;
  /** For tests: how often to look for an answer, ms. */
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  pinRounds?: number;
}

export class AapsService {
  readonly client: ClientControl;
  private armedUntil = 0;
  private last: { at: number; command: string; result: AapsResult } | undefined;
  private readonly now: () => number;
  private readonly clientFor: (token: string) => NightscoutClient;
  private tokenClient: { token: string; client: NightscoutClient } | undefined;

  constructor(
    private readonly ns: NightscoutClient | undefined,
    private readonly nsUrl: URL | undefined,
    store: JsonStore,
    private readonly password: string | undefined,
    opts: AapsOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.clientFor =
      opts.clientFor ??
      ((token) => {
        if (nsUrl === undefined) throw new AapsError('Nightscout is not set up', 409);
        return new NightscoutClient(nsUrl, token);
      });
    const transport: SettingsTransport = {
      put: (id, doc) => this.settingsClient().putSetting(id, doc),
      get: async (id) => (await this.settingsClient().getSetting(id)) as Doc | undefined,
      list: async (limit) => (await this.settingsClient().listSettings(limit)) as Doc[],
    };
    this.client = new ClientControl(
      transport,
      {
        read: async () => (await store.read<Pairing | null>('aaps-pairing')) ?? undefined,
        write: (p) => store.write('aaps-pairing', p ?? null),
      },
      {
        now: this.now,
        ...(opts.pollMs !== undefined ? { pollMs: opts.pollMs } : {}),
        ...(opts.sleep !== undefined ? { sleep: opts.sleep } : {}),
        ...(opts.pinRounds !== undefined ? { pinRounds: opts.pinRounds } : {}),
        acceptToken: (token) => this.tokenWorks(token),
      },
    );
  }

  async load(): Promise<void> {
    await this.client.load();
  }

  /**
   * Client-control documents go with the token AndroidAPS made for this client when there is
   * one: once AndroidAPS has seen a command written with it, it refuses commands written with
   * another. Readings and records keep Phantom's own token.
   */
  private settingsClient(): NightscoutClient {
    const token = this.client.nightscoutToken;
    if (token !== undefined) {
      if (this.tokenClient?.token !== token) {
        this.tokenClient = { token, client: this.clientFor(token) };
      }
      return this.tokenClient.client;
    }
    if (this.ns === undefined) throw new AapsError('Nightscout is not set up', 409);
    return this.ns;
  }

  /** A handed-over token is kept only if it logs in and may write settings documents. */
  private async tokenWorks(token: string): Promise<boolean> {
    try {
      const s = await this.clientFor(token).status();
      const settings = s.apiPermissions.settings ?? '';
      return settings.includes('c') && settings.includes('u');
    } catch {
      return false;
    }
  }

  get armed(): boolean {
    return this.armedUntil > this.now();
  }

  status(): Record<string, unknown> {
    const pairing = this.client.state;
    const missing: string[] = [];
    if (this.ns === undefined)
      missing.push('Nightscout is not set up (NIGHTSCOUT_URL, NIGHTSCOUT_TOKEN)');
    if (!pairing.paired) {
      missing.push(
        'Not paired: commands go as plain records, which AndroidAPS takes only with "allow client control" off',
      );
    } else if (pairing.waitingForKeyExchange) {
      missing.push(
        'The pairing is waiting for AndroidAPS to answer: is its Nightscout websocket on?',
      );
    }
    if (this.password === undefined) {
      missing.push('PHANTOM_PASSWORD is not set, so commands that deliver insulin stay off');
    }
    return {
      setup: pairing.paired ? 'signed' : 'records',
      pairing,
      armed: this.armed ? { until: this.armedUntil } : null,
      passwordSet: this.password !== undefined,
      lastCommand: this.last ?? null,
      checkedAgainst: CHECKED_AGAINST,
      missing,
    };
  }

  // ------------------------------------------------------------ pairing

  async pair(body: { pin?: unknown; setupCode?: unknown }): Promise<AapsResult> {
    if (this.ns === undefined) throw new AapsError('Nightscout is not set up', 409);
    let sent: CommandResult;
    if (typeof body.pin === 'string' || typeof body.pin === 'number') {
      sent = await this.guard(() => this.client.pairWithPin(String(body.pin)));
    } else if (typeof body.setupCode === 'string') {
      const text = body.setupCode;
      const url = this.setupCodeUrl(text);
      if (url !== undefined && this.nsUrl !== undefined && url.origin !== this.nsUrl.origin) {
        throw new AapsError(
          `the setup code is for ${url.origin}, but Phantom uses ${this.nsUrl.origin}`,
          409,
        );
      }
      sent = (await this.guard(() => this.client.pairWithSetupCode(text))).result;
    } else {
      throw new AapsError('send {"pin": "12345678"} or {"setupCode": "<the code\'s text>"}', 400);
    }
    return this.remember('pair', {
      ok: sent.status === 'Ok',
      via: 'signed',
      sent,
      message:
        sent.status === 'Ok'
          ? `Paired as ${this.client.state.paired ? this.client.state.role : '?'}.`
          : `Paired, but the first ping was not answered (${sent.reason ?? sent.status}).`,
    });
  }

  private setupCodeUrl(text: string): URL | undefined {
    try {
      const url = (JSON.parse(text) as { url?: unknown }).url;
      return typeof url === 'string' ? new URL(url) : undefined;
    } catch {
      return undefined;
    }
  }

  async unpair(): Promise<void> {
    await this.client.unpair();
    this.tokenClient = undefined;
    this.armedUntil = 0;
  }

  async ping(): Promise<AapsResult> {
    this.requirePaired();
    if (this.client.state.paired && this.client.state.waitingForKeyExchange) {
      await this.guard(() => this.client.checkKeyExchange());
      await this.client.retryHelloIfStale();
    }
    const sent = await this.guard(() => this.client.ping());
    return this.remember('ping', {
      ok: sent.status === 'Ok',
      via: 'signed',
      sent,
      message:
        sent.status === 'Ok'
          ? 'AndroidAPS answered.'
          : `No good answer: ${sent.reason ?? sent.status}.`,
    });
  }

  // ------------------------------------------------------------ arming

  arm(minutes: number): { until: number } {
    if (this.password === undefined) {
      throw new AapsError('set PHANTOM_PASSWORD first: delivery commands need the lock', 409);
    }
    const m = Math.min(Math.max(minutes, 1), MAX_ARM_MINUTES);
    this.armedUntil = this.now() + m * 60_000;
    return { until: this.armedUntil };
  }

  disarm(): void {
    this.armedUntil = 0;
  }

  private requireArmed(): void {
    if (this.password === undefined) {
      throw new AapsError('commands that deliver insulin need PHANTOM_PASSWORD set', 409);
    }
    if (!this.armed) {
      throw new AapsError(
        'delivery is not armed: POST /api/aaps/control/arm?minutes=30 first',
        409,
      );
    }
  }

  // ------------------------------------------------------------ commands

  carbs(grams: number, atMinutes: number, overMinutes: number, via: Via): Promise<AapsResult> {
    const at = this.now() + atMinutes * 60_000;
    return this.command(
      'carbs',
      via,
      () =>
        this.record(
          {
            eventType: 'Carb Correction',
            carbs: grams,
            ...(overMinutes > 0 ? { duration: overMinutes } : {}),
          },
          at,
        ),
      [
        {
          type: 'bolus',
          insulin: 0,
          carbs: Math.round(grams),
          carbsTimeOffsetMinutes: Math.round(atMinutes),
          carbsDurationHours: Math.round(overMinutes / 60),
        },
      ],
      `${grams} g of carbs entered`,
    );
  }

  tempTarget(target: number, minutes: number, reason: string, via: Via): Promise<AapsResult> {
    return this.command(
      'temp-target',
      via,
      () =>
        this.record({
          eventType: 'Temporary Target',
          targetBottom: target,
          targetTop: target,
          duration: minutes,
          reason,
          units: 'mg/dl',
        }),
      [
        {
          type: 'temp_target',
          reason,
          lowMgdl: target,
          highMgdl: target,
          durationMinutes: minutes,
        },
      ],
      `temp target ${target} mg/dL for ${minutes} min`,
    );
  }

  /** Ends the temp target: a temp target of no length. */
  cancelTempTarget(via: Via): Promise<AapsResult> {
    return this.command(
      'temp-target-cancel',
      via,
      () => this.record({ eventType: 'Temporary Target', duration: 0 }),
      [{ type: 'temp_target', reason: 'Custom', lowMgdl: 0, highMgdl: 0, durationMinutes: 0 }],
      'temp target cancelled',
    );
  }

  profileSwitch(
    name: string | undefined,
    percent: number,
    minutes: number,
    via: Via,
  ): Promise<AapsResult> {
    return this.command(
      'profile-switch',
      via,
      () => {
        if (name === undefined) {
          throw new AapsError('a profile switch written as a record needs the profile name', 400);
        }
        return this.record({
          eventType: 'Profile Switch',
          profile: name,
          percentage: percent,
          timeshift: 0,
          duration: minutes,
        });
      },
      [
        {
          type: 'profile_switch',
          percentage: percent,
          timeShiftHours: 0,
          durationMinutes: minutes,
          ...(name !== undefined ? { profileName: name } : {}),
        },
      ],
      `profile ${name ?? 'in use'} at ${percent} %`,
    );
  }

  loopMode(mode: LoopMode, minutes: number, via: Via): Promise<AapsResult> {
    const runningMode = LOOP_MODES[mode];
    return this.command(
      'loop-mode',
      via,
      () =>
        this.record({
          eventType: 'OpenAPS Offline',
          mode: runningMode,
          reason: runningMode,
          duration: minutes,
        }),
      [{ type: 'running_mode', runningMode, durationMinutes: minutes }],
      `loop mode ${mode}${minutes > 0 ? ` for ${minutes} min` : ''}`,
    );
  }

  therapyEvent(body: Record<string, unknown>, via: Via): Promise<AapsResult> {
    const notes = typeof body['notes'] === 'string' ? body['notes'] : undefined;
    const duration = typeof body['duration'] === 'number' ? body['duration'] : undefined;
    return this.command(
      'therapy-event',
      via,
      () => {
        if (typeof body['eventType'] !== 'string') {
          throw new AapsError('a therapy event written as a record needs eventType', 400);
        }
        return this.record({ ...body });
      },
      () => {
        if (typeof body['teType'] !== 'string') {
          throw new AapsError(
            "a signed therapy event needs teType (AndroidAPS's name, e.g. NOTE)",
            400,
          );
        }
        return [
          {
            type: 'therapy_event',
            teType: body['teType'],
            timestamp: this.now(),
            ...(notes !== undefined ? { notes } : {}),
            ...(duration !== undefined ? { durationMinutes: duration } : {}),
          },
        ];
      },
      'therapy event',
    );
  }

  /** Any treatment, written as given (record way only). */
  async treatment(body: Record<string, unknown>): Promise<AapsResult> {
    if (typeof body['eventType'] !== 'string') throw new AapsError('eventType is needed', 400);
    const record = await this.record(body);
    return this.remember('treatment', {
      ok: true,
      via: 'record',
      record,
      message: 'treatment written',
    });
  }

  async bolus(units: number, previewOnly: boolean): Promise<AapsResult> {
    this.requirePaired('a bolus that AndroidAPS delivers');
    if (!previewOnly) this.requireArmed();
    return this.signed('bolus', [{ type: 'bolus', insulin: units }], `${units} U bolus`, {
      previewOnly,
    });
  }

  async wizard(w: WizardInput, previewOnly: boolean): Promise<AapsResult> {
    this.requirePaired("AndroidAPS's bolus wizard");
    if (!previewOnly) this.requireArmed();
    const r = await this.guard(() =>
      this.client.prepareAndCommit(() => this.client.prepareWizard(w), { previewOnly }),
    );
    return this.remember('wizard', this.signedResult(r, previewOnly, 'wizard bolus'));
  }

  async tempBasal(rate: number, minutes: number): Promise<AapsResult> {
    this.requirePaired('a temp basal');
    this.requireArmed();
    return this.signed(
      'temp-basal',
      [{ type: 'temp_basal', rate, isPercent: false, durationMinutes: minutes }],
      `temp basal ${rate} U/h for ${minutes} min`,
      { pumpDirect: true },
    );
  }

  async cancelTempBasal(): Promise<AapsResult> {
    this.requirePaired('cancelling a temp basal');
    return this.signed(
      'temp-basal-cancel',
      [{ type: 'cancel_temp_basal' }],
      'temp basal cancelled',
      {
        pumpDirect: true,
      },
    );
  }

  async stopBolus(): Promise<AapsResult> {
    this.requirePaired('stopping a bolus');
    const sent = await this.guard(() => this.client.stopBolus());
    return this.remember('bolus-stop', { ok: true, via: 'signed', sent, message: 'stop sent' });
  }

  async dismissAlarm(): Promise<AapsResult> {
    this.requirePaired('dismissing an alarm');
    const sent = await this.guard(() => this.client.dismissAlarm());
    return this.remember('alarm-dismiss', {
      ok: true,
      via: 'signed',
      sent,
      message: 'dismiss sent',
    });
  }

  // ------------------------------------------------------------ plumbing

  private requirePaired(what?: string): void {
    if (!this.client.state.paired) {
      throw new AapsError(
        what === undefined
          ? 'not paired with AndroidAPS'
          : `${what} needs Phantom paired with AndroidAPS's client control`,
        409,
      );
    }
  }

  private async command(
    name: string,
    via: Via,
    asRecord: () => Promise<Record<string, unknown>>,
    actions: BatchAction[] | (() => BatchAction[]),
    what: string,
  ): Promise<AapsResult> {
    const signed = via === 'signed' || (via === 'auto' && this.client.state.paired);
    if (signed) {
      this.requirePaired();
      return this.signed(name, typeof actions === 'function' ? actions() : actions, what);
    }
    const record = await asRecord();
    return this.remember(name, {
      ok: true,
      via: 'record',
      record,
      message: `${what}: written to Nightscout as a record`,
    });
  }

  private async signed(
    name: string,
    actions: BatchAction[],
    what: string,
    opts: { previewOnly?: boolean; pumpDirect?: boolean } = {},
  ): Promise<AapsResult> {
    const r = await this.guard(() =>
      this.client.prepareAndCommit(() => this.client.prepareBatch(actions), opts),
    );
    return this.remember(name, this.signedResult(r, opts.previewOnly ?? false, what));
  }

  private signedResult(
    r: { prepare: CommandResult; preview?: BolusPreview; commit?: CommandResult },
    previewOnly: boolean,
    what: string,
  ): AapsResult {
    const base = {
      via: 'signed' as const,
      prepare: r.prepare,
      ...(r.preview !== undefined ? { preview: r.preview } : {}),
      ...(r.commit !== undefined ? { commit: r.commit } : {}),
    };
    if (r.preview === undefined) {
      return {
        ...base,
        ok: false,
        message: `AndroidAPS did not prepare it: ${r.prepare.reason ?? r.prepare.status}${
          r.prepare.payload !== undefined && r.prepare.status !== 'Ok'
            ? ` (${r.prepare.payload})`
            : ''
        }`,
      };
    }
    if (previewOnly) return { ...base, ok: true, message: `${what}: prepared, not committed` };
    const c = r.commit;
    if (c?.status === 'Ok')
      return { ...base, ok: true, message: `${what}: AndroidAPS accepted it` };
    return {
      ...base,
      ok: false,
      message: `${what}: commit ${c?.status ?? 'not sent'}${c?.reason !== undefined ? ` (${c.reason})` : ''}`,
    };
  }

  /** Writes a treatment the record way. */
  private async record(
    fields: Record<string, unknown>,
    at = this.now(),
  ): Promise<Record<string, unknown>> {
    if (this.ns === undefined) throw new AapsError('Nightscout is not set up', 409);
    const doc = {
      date: at,
      created_at: new Date(at).toISOString(),
      app: 'phantom',
      enteredBy: 'Phantom',
      ...fields,
    };
    try {
      const r = await this.ns.create('treatments', doc);
      return { ...doc, identifier: r.identifier };
    } catch (e) {
      throw new AapsError(
        `Nightscout refused the record: ${e instanceof Error ? e.message : String(e)}`,
        502,
      );
    }
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AapsError) throw e;
      if (e instanceof SetupCodeError) throw new AapsError(e.message, 400);
      if (e instanceof ClientControlError) throw new AapsError(e.message, 409);
      throw new AapsError(
        `talking to Nightscout failed: ${e instanceof Error ? e.message : String(e)}`,
        502,
      );
    }
  }

  private remember(command: string, result: AapsResult): AapsResult {
    this.last = { at: this.now(), command, result };
    return result;
  }
}
