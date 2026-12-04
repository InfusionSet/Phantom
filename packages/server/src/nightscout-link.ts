import type {
  Collection,
  NightscoutClient,
  ServerStatus,
  SgvEntry,
  StoredDoc,
} from './nightscout.js';
import type { JsonStore } from './storage.js';

/** How far back Phantom keeps what the loop did (treatments, device status). */
export const READ_BACK_WINDOW_MS = 24 * 3_600_000;
/** Most readings sent in one tick, so a long outage drains gradually. */
const MAX_UPLOADS_PER_FLUSH = 50;
/** Readings older than this are dropped from the upload queue instead of sent. */
const MAX_QUEUE_AGE_MS = 7 * 24 * 3_600_000;
const HISTORY_PAGE = 500;
const MAX_PAGES = 20;

export interface LinkStatus {
  configured: boolean;
  /** The token's access per collection, from the last successful check. */
  permissions: ServerStatus['apiPermissions'] | null;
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

interface Persisted {
  queue: SgvEntry[];
}

/** A cache of one collection's recent documents, kept current through v3 `history`. */
class Mirror {
  private docs = new Map<string, StoredDoc>();
  cursor: number;

  constructor(
    readonly collection: Collection,
    private readonly timeOf: (d: StoredDoc) => number,
    now: number,
  ) {
    this.cursor = now - READ_BACK_WINDOW_MS;
  }

  apply(changes: StoredDoc[], now: number): void {
    for (const d of changes) {
      if (d.isValid === false) this.docs.delete(d.identifier);
      else this.docs.set(d.identifier, d);
      if (d.srvModified > this.cursor) this.cursor = d.srvModified;
    }
    const oldest = now - READ_BACK_WINDOW_MS;
    for (const [id, d] of this.docs) if (this.timeOf(d) < oldest) this.docs.delete(id);
  }

  list(since = 0): StoredDoc[] {
    return [...this.docs.values()]
      .filter((d) => this.timeOf(d) >= since)
      .sort((a, b) => this.timeOf(a) - this.timeOf(b));
  }

  get size(): number {
    return this.docs.size;
  }
}

function docTime(d: StoredDoc): number {
  if (typeof d['date'] === 'number') return d['date'];
  const c = d['created_at'];
  if (typeof c === 'string') {
    const t = Date.parse(c);
    if (!Number.isNaN(t)) return t;
  }
  return d.srvCreated ?? d.srvModified;
}

/**
 * Phantom's side of the Nightscout link: queues CGM readings and sends them
 * (surviving restarts and outages), and mirrors what the loop wrote back
 * (treatments, device status, the active profile).
 */
export class NightscoutLink {
  private queue: SgvEntry[] = [];
  private readonly treatments: Mirror;
  private readonly devicestatus: Mirror;
  private profile: StoredDoc | undefined;
  private profileCursor = 0;
  private status: Omit<LinkStatus, 'queued' | 'treatments' | 'devicestatus' | 'profileAt'>;

  constructor(
    private readonly client: NightscoutClient | undefined,
    private readonly store: JsonStore,
    private readonly now: () => number = Date.now,
  ) {
    const t = now();
    this.treatments = new Mirror('treatments', docTime, t);
    this.devicestatus = new Mirror('devicestatus', docTime, t);
    this.status = {
      configured: client !== undefined,
      permissions: null,
      serverVersion: null,
      lastCheckAt: null,
      lastUploadAt: null,
      lastPullAt: null,
      lastError: null,
    };
  }

  async load(): Promise<void> {
    const saved = await this.store.read<Persisted>('nightscout-queue');
    this.queue = saved?.queue ?? [];
  }

  private async save(): Promise<void> {
    await this.store.write('nightscout-queue', { queue: this.queue } satisfies Persisted);
  }

  private fail(e: unknown): void {
    this.status.lastError = { at: this.now(), message: e instanceof Error ? e.message : String(e) };
  }

  getStatus(): LinkStatus {
    return {
      ...this.status,
      queued: this.queue.length,
      treatments: this.treatments.size,
      devicestatus: this.devicestatus.size,
      profileAt: this.profile === undefined ? null : docTime(this.profile),
    };
  }

  /** Checks URL and token; records the token's permissions. */
  async check(): Promise<LinkStatus> {
    if (this.client === undefined) return this.getStatus();
    try {
      const s = await this.client.status();
      this.status.permissions = s.apiPermissions;
      this.status.serverVersion = s.version;
      this.status.lastCheckAt = this.now();
      this.status.lastError = null;
    } catch (e) {
      this.fail(e);
    }
    return this.getStatus();
  }

  async enqueue(entries: SgvEntry[]): Promise<void> {
    if (entries.length === 0) return;
    this.queue.push(...entries);
    await this.save();
  }

  /** Sends queued readings, oldest first. Stops at the first failure and keeps the rest. */
  async flush(): Promise<number> {
    if (this.client === undefined || this.queue.length === 0) return 0;
    const oldest = this.now() - MAX_QUEUE_AGE_MS;
    this.queue = this.queue.filter((e) => e.date >= oldest);
    let sent = 0;
    try {
      while (sent < MAX_UPLOADS_PER_FLUSH && this.queue.length > 0) {
        const entry = this.queue[0];
        if (entry === undefined) break;
        await this.client.create('entries', { ...entry });
        this.queue.shift();
        sent++;
      }
      if (sent > 0) this.status.lastUploadAt = this.now();
    } catch (e) {
      this.fail(e);
    } finally {
      if (sent > 0) await this.save();
    }
    return sent;
  }

  private async pullMirror(m: Mirror): Promise<void> {
    if (this.client === undefined) return;
    for (let page = 0; page < MAX_PAGES; page++) {
      const changes = await this.client.history(m.collection, m.cursor, HISTORY_PAGE);
      m.apply(changes, this.now());
      if (changes.length < HISTORY_PAGE) return;
    }
  }

  /** Reads what changed in Nightscout since the last pull. */
  async pull(): Promise<void> {
    if (this.client === undefined) return;
    try {
      const lm = await this.client.lastModified();
      const c = lm.collections;
      if ((c.treatments ?? 0) > this.treatments.cursor) await this.pullMirror(this.treatments);
      if ((c.devicestatus ?? 0) > this.devicestatus.cursor)
        await this.pullMirror(this.devicestatus);
      if ((c.profile ?? 0) > this.profileCursor) {
        this.profile = await this.client.latestProfile();
        this.profileCursor = c.profile ?? 0;
      }
      this.status.lastPullAt = this.now();
    } catch (e) {
      this.fail(e);
    }
  }

  /** Writes a treatment (e.g. announced carbs). Throws when Nightscout is not set up or fails. */
  async createTreatment(doc: Record<string, unknown>): Promise<string> {
    if (this.client === undefined) throw new Error('Nightscout is not configured');
    try {
      const r = await this.client.create('treatments', doc);
      return r.identifier;
    } catch (e) {
      this.fail(e);
      throw e;
    }
  }

  getTreatments(since?: number): StoredDoc[] {
    return this.treatments.list(since);
  }

  getDeviceStatus(since?: number): StoredDoc[] {
    return this.devicestatus.list(since);
  }

  getProfile(): StoredDoc | undefined {
    return this.profile;
  }
}
