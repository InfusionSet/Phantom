import { createHash } from 'node:crypto';

/** One CGM reading as Nightscout stores it (an "sgv" entry). */
export interface SgvEntry {
  type: 'sgv';
  sgv: number;
  date: number;
  dateString: string;
  direction?: string;
  device: string;
}

export interface NightscoutAuth {
  token?: string | undefined;
  apiSecret?: string | undefined;
}

export class NightscoutError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

type FetchLike = typeof fetch;

/**
 * A thin Nightscout API v1 client. Auth is either an access token (sent as the
 * `token` query parameter) or the API_SECRET (sent as its SHA-1 hex in the
 * `api-secret` header), which is what Nightscout accepts.
 */
export class NightscoutClient {
  private readonly secretHash: string | undefined;

  constructor(
    private readonly baseUrl: URL,
    private readonly auth: NightscoutAuth,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    this.secretHash =
      auth.apiSecret === undefined
        ? undefined
        : createHash('sha1').update(auth.apiSecret).digest('hex');
  }

  url(apiPath: string, query: Record<string, string> = {}): URL {
    const base = this.baseUrl.href.endsWith('/') ? this.baseUrl.href : `${this.baseUrl.href}/`;
    const u = new URL(apiPath.replace(/^\//, ''), base);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    if (this.auth.token !== undefined) u.searchParams.set('token', this.auth.token);
    return u;
  }

  private headers(hasBody: boolean): Record<string, string> {
    const h: Record<string, string> = { accept: 'application/json' };
    if (hasBody) h['content-type'] = 'application/json';
    if (this.secretHash !== undefined) h['api-secret'] = this.secretHash;
    return h;
  }

  async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    apiPath: string,
    opts: { query?: Record<string, string>; body?: unknown } = {},
  ): Promise<T> {
    const res = await this.fetchImpl(this.url(apiPath, opts.query), {
      method,
      headers: this.headers(opts.body !== undefined),
      body: opts.body === undefined ? null : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new NightscoutError(`${method} ${apiPath}: HTTP ${res.status}`, res.status);
    }
    const text = await res.text();
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  /** Server status; also proves the URL and credentials work. */
  status(): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/v1/status.json');
  }

  uploadEntries(entries: SgvEntry[]): Promise<unknown> {
    return this.request('POST', '/api/v1/entries.json', { body: entries });
  }
}
