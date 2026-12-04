/**
 * Nightscout API v3 client.
 *
 * Why v3: it is what AndroidAPS's own Nightscout client uses, every document gets a
 * server `identifier` and `srvModified` time, and the `history` operation returns
 * everything changed since a given time (deletions included), which is exactly what
 * Phantom needs to follow what the loop did without missing or re-reading records.
 *
 * Auth: v3 does not accept API_SECRET. A Nightscout access token (Admin Tools,
 * a subject with a role such as `careportal` plus read access) is exchanged at
 * /api/v2/authorization/request/<token> for a short-lived JWT, sent as
 * `Authorization: Bearer <jwt>`. The JWT is renewed before it expires, and once
 * more on a 401.
 *
 * One exception uses API v1, with the same JWT: seeding a fresh Nightscout with weeks of past
 * readings (seed.ts). v1 takes a batch of entries in one call, where v3 takes one document a
 * call, and its writes are not announced on v3's `/storage` websocket, so a loop listening there
 * is not sent thousands of old readings. v1 also removes every entry matching a query in one call.
 */

export type Collection =
  'entries' | 'treatments' | 'devicestatus' | 'profile' | 'settings' | 'food';

/** Every v3 document carries these once stored. */
export interface StoredDoc {
  identifier: string;
  srvModified: number;
  srvCreated?: number;
  /** false marks a deleted document in history results. */
  isValid?: boolean;
  [key: string]: unknown;
}

/** One CGM reading as Phantom uploads it (an `sgv` entry). */
export interface SgvEntry {
  type: 'sgv';
  sgv: number;
  date: number;
  dateString: string;
  direction: Direction;
  device: string;
  app: string;
  utcOffset: number;
  noise?: number;
  identifier?: string;
  /** Marks the document as invented, with the patient and the seed behind it. */
  simulated?: true;
  patient?: string;
  seed?: number;
}

export type Direction =
  | 'DoubleUp'
  | 'SingleUp'
  | 'FortyFiveUp'
  | 'Flat'
  | 'FortyFiveDown'
  | 'SingleDown'
  | 'DoubleDown'
  | 'NOT COMPUTABLE'
  | 'NONE';

export interface CreateResult {
  identifier: string;
  lastModified?: number;
  /** true when Nightscout matched an existing document instead of inserting. */
  isDeduplication?: boolean;
}

export interface ServerStatus {
  version: string;
  apiVersion: string;
  srvDate: number;
  apiPermissions: Partial<Record<Collection, string>>;
}

export class NightscoutError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'NightscoutError';
  }
}

type FetchLike = typeof fetch;

interface Jwt {
  token: string;
  /** Expiry, ms since epoch. */
  expiresAt: number;
}

/** Renew the JWT this long before Nightscout says it expires. */
const RENEW_MARGIN_MS = 5 * 60_000;

export class NightscoutClient {
  private jwt: Jwt | undefined;
  private pendingAuth: Promise<Jwt> | undefined;

  constructor(
    private readonly baseUrl: URL,
    private readonly accessToken: string,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  url(apiPath: string, query: Record<string, string | number> = {}): URL {
    const base = this.baseUrl.href.endsWith('/') ? this.baseUrl.href : `${this.baseUrl.href}/`;
    const u = new URL(apiPath.replace(/^\//, ''), base);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, String(v));
    return u;
  }

  private async authorize(): Promise<Jwt> {
    if (this.jwt !== undefined && this.jwt.expiresAt - RENEW_MARGIN_MS > this.now()) {
      return this.jwt;
    }
    this.pendingAuth ??= (async () => {
      try {
        const res = await this.fetchImpl(
          this.url(`/api/v2/authorization/request/${encodeURIComponent(this.accessToken)}`),
          { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) },
        );
        if (!res.ok) {
          throw new NightscoutError(
            res.status === 401
              ? 'Nightscout refused the access token'
              : `token exchange failed: HTTP ${res.status}`,
            res.status,
          );
        }
        const body = (await res.json()) as { token?: unknown; exp?: unknown };
        if (typeof body.token !== 'string') {
          throw new NightscoutError('token exchange answered without a token');
        }
        // `exp` is seconds since epoch; assume one hour if it is missing.
        const expiresAt = typeof body.exp === 'number' ? body.exp * 1000 : this.now() + 3_600_000;
        this.jwt = { token: body.token, expiresAt };
        return this.jwt;
      } finally {
        this.pendingAuth = undefined;
      }
    })();
    return this.pendingAuth;
  }

  /** One v3 call. Unwraps `{status, result}`; returns the whole body when there is no `result`. */
  async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    apiPath: string,
    opts: { query?: Record<string, string | number>; body?: unknown } = {},
  ): Promise<T> {
    const body = await this.call<Record<string, unknown> | undefined>(
      method,
      `/api/v3${apiPath}`,
      apiPath,
      opts,
    );
    if (body === undefined) return undefined as T;
    return ('result' in body ? body['result'] : body) as T;
  }

  /** One call with the JWT, to any API path; the parsed JSON body (undefined when empty). */
  private async call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    fullPath: string,
    label: string,
    opts: { query?: Record<string, string | number>; body?: unknown },
  ): Promise<T> {
    const send = async (jwt: Jwt): Promise<Response> => {
      const headers: Record<string, string> = {
        accept: 'application/json',
        authorization: `Bearer ${jwt.token}`,
      };
      if (opts.body !== undefined) headers['content-type'] = 'application/json';
      return this.fetchImpl(this.url(fullPath, opts.query), {
        method,
        headers,
        body: opts.body === undefined ? null : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(15_000),
      });
    };

    let res = await send(await this.authorize());
    if (res.status === 401) {
      this.jwt = undefined;
      res = await send(await this.authorize());
    }
    const text = await res.text();
    if (!res.ok) {
      let detail = '';
      try {
        const msg = (JSON.parse(text) as { message?: unknown }).message;
        if (typeof msg === 'string') detail = `: ${msg}`;
      } catch {
        // not JSON
      }
      throw new NightscoutError(`${method} ${label}: HTTP ${res.status}${detail}`, res.status);
    }
    if (text === '') return undefined as T;
    return JSON.parse(text) as T;
  }

  /**
   * API v1: stores a batch of entries in one call. Nightscout matches each on its time and type,
   * so sending the same entries again replaces them instead of adding copies.
   */
  async createEntriesV1(entries: readonly object[]): Promise<void> {
    await this.call('POST', '/api/v1/entries', 'v1 entries', { body: entries });
  }

  /**
   * API v1: removes every entry whose `field` equals `value`, however old; the number removed.
   * A v1 query with no date in it only reaches the last few days (Nightscout 15 removed the
   * newest 4 days of a 28-day seed), so it carries `date ≥ 0`.
   */
  async deleteEntriesV1(field: string, value: string): Promise<number> {
    const body = await this.call<{ n?: unknown; deletedCount?: unknown } | undefined>(
      'DELETE',
      '/api/v1/entries',
      'v1 entries',
      { query: { [`find[${field}]`]: value, 'find[date][$gte]': 0 } },
    );
    const n = body?.deletedCount ?? body?.n;
    return typeof n === 'number' ? n : 0;
  }

  /** Versions and this token's permissions per collection; also proves URL and token work. */
  status(): Promise<ServerStatus> {
    return this.request('GET', '/status');
  }

  /** Latest srvModified per collection. */
  lastModified(): Promise<{ srvDate: number; collections: Partial<Record<Collection, number>> }> {
    return this.request('GET', '/lastModified');
  }

  async create(collection: Collection, doc: Record<string, unknown>): Promise<CreateResult> {
    // CREATE answers {status, identifier, lastModified[, isDeduplication]} with no `result`.
    return this.request<CreateResult>('POST', `/${collection}`, { body: doc });
  }

  search<T = StoredDoc>(
    collection: Collection,
    query: Record<string, string | number> = {},
  ): Promise<T[]> {
    return this.request('GET', `/${collection}`, { query });
  }

  /** Everything created, changed or deleted since `since` (srvModified, ms), oldest first. */
  history(collection: Collection, since: number, limit = 500): Promise<StoredDoc[]> {
    return this.request('GET', `/${collection}/history/${Math.max(0, Math.floor(since))}`, {
      query: { limit },
    });
  }

  /** Creates or overwrites the settings document with this identifier. */
  async putSetting(identifier: string, doc: Record<string, unknown>): Promise<void> {
    await this.request('PUT', `/settings/${encodeURIComponent(identifier)}`, {
      body: { ...doc, identifier },
    });
  }

  /** A settings document; undefined when there is none, or it was deleted. */
  async getSetting(identifier: string): Promise<StoredDoc | undefined> {
    try {
      const doc = await this.request<StoredDoc | null>(
        'GET',
        `/settings/${encodeURIComponent(identifier)}`,
      );
      return doc ?? undefined;
    } catch (e) {
      if (e instanceof NightscoutError && (e.status === 404 || e.status === 410)) return undefined;
      throw e;
    }
  }

  /** Up to `limit` settings documents. Listing them needs `api:settings:admin`. */
  listSettings(limit = 500): Promise<StoredDoc[]> {
    return this.search('settings', { limit });
  }

  /** The newest profile document (the one AndroidAPS or the user stored last). */
  async latestProfile(): Promise<StoredDoc | undefined> {
    const docs = await this.search('profile', { sort$desc: 'date', limit: 1 });
    return docs[0];
  }
}
