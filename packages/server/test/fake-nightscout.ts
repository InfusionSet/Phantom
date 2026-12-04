/**
 * An in-memory stand-in for Nightscout's API v3, enough for Phantom's client:
 * token exchange, status, lastModified, create, search (sort + limit) and history.
 * Used as a `fetch` replacement in tests.
 */
export interface FakeDoc {
  identifier: string;
  srvModified: number;
  srvCreated: number;
  isValid?: boolean;
  [k: string]: unknown;
}

export class FakeNightscout {
  readonly token = 'phantom-0123456789abcdef';
  collections = new Map<string, FakeDoc[]>();
  clock = 1_800_000_000_000;
  requests: { method: string; url: URL; auth: string | null; body: unknown }[] = [];
  jwtCount = 0;
  /** Set to make the next N API calls answer with this status. */
  failNext: { status: number; count: number } | undefined;
  /** JWTs the server still accepts. */
  private liveJwts = new Set<string>();

  private tick(): number {
    return ++this.clock;
  }

  docs(collection: string): FakeDoc[] {
    let c = this.collections.get(collection);
    if (c === undefined) {
      c = [];
      this.collections.set(collection, c);
    }
    return c;
  }

  insert(collection: string, doc: Record<string, unknown>): FakeDoc {
    const t = this.tick();
    const stored: FakeDoc = {
      ...doc,
      identifier: `id-${collection}-${this.docs(collection).length + 1}`,
      srvModified: t,
      srvCreated: t,
    };
    this.docs(collection).push(stored);
    return stored;
  }

  /** Called after every create or update, as Nightscout's websocket announces them. */
  listeners: ((collection: string, identifier: string, doc: Record<string, unknown>) => void)[] =
    [];

  /** Creates or replaces the document with this identifier (API v3 PUT). */
  upsert(collection: string, identifier: string, doc: Record<string, unknown>): FakeDoc {
    const t = this.tick();
    const docs = this.docs(collection);
    const i = docs.findIndex((x) => x.identifier === identifier);
    const stored: FakeDoc = {
      ...doc,
      identifier,
      srvModified: t,
      srvCreated: i >= 0 ? (docs[i]?.srvCreated ?? t) : t,
    };
    if (i >= 0) docs[i] = stored;
    else docs.push(stored);
    for (const l of this.listeners) l(collection, identifier, stored);
    return stored;
  }

  remove(collection: string, identifier: string): void {
    const d = this.docs(collection).find((x) => x.identifier === identifier);
    if (d !== undefined) {
      d.isValid = false;
      d.srvModified = this.tick();
    }
  }

  expireJwts(): void {
    this.liveJwts.clear();
  }

  private json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    this.requests.push({ method, url, auth: headers['authorization'] ?? null, body });

    const p = url.pathname;
    const authMatch = /\/api\/v2\/authorization\/request\/(.+)$/.exec(p);
    if (authMatch !== null) {
      if (decodeURIComponent(authMatch[1] ?? '') !== this.token) {
        return this.json(401, { status: 401, message: 'Unauthorized' });
      }
      const jwt = `jwt-${++this.jwtCount}`;
      this.liveJwts.add(jwt);
      return this.json(200, { token: jwt, exp: Math.floor(this.clock / 1000) + 3600 });
    }

    const v3 = /\/api\/v3\/(.*)$/.exec(p);
    if (v3 === null) return this.json(404, { status: 404 });
    const jwt = headers['authorization']?.replace(/^Bearer /, '') ?? '';
    if (!this.liveJwts.has(jwt)) return this.json(401, { status: 401, message: 'Bad token' });
    if (this.failNext !== undefined && this.failNext.count > 0) {
      this.failNext.count--;
      return this.json(this.failNext.status, { status: this.failNext.status, message: 'boom' });
    }

    const parts = (v3[1] ?? '').split('/');
    const [collection, second, third] = parts;
    if (collection === 'status') {
      return this.json(200, {
        status: 200,
        result: {
          version: '15.0.0',
          apiVersion: '3.0.4',
          srvDate: this.clock,
          apiPermissions: {
            entries: 'crud',
            treatments: 'crud',
            devicestatus: 'r',
            profile: 'r',
            settings: 'crud',
          },
        },
      });
    }
    if (collection === 'lastModified') {
      const collections: Record<string, number> = {};
      for (const [name, docs] of this.collections) {
        collections[name] = Math.max(0, ...docs.map((d) => d.srvModified));
      }
      return this.json(200, { status: 200, result: { srvDate: this.clock, collections } });
    }
    if (collection === undefined) return this.json(404, { status: 404 });

    if (method === 'POST' && second === undefined) {
      const stored = this.insert(collection, body as Record<string, unknown>);
      return this.json(201, {
        status: 201,
        identifier: stored.identifier,
        lastModified: stored.srvModified,
      });
    }
    if (method === 'PUT' && second !== undefined && third === undefined) {
      const id = decodeURIComponent(second);
      this.upsert(collection, id, body as Record<string, unknown>);
      return this.json(200, { status: 200 });
    }
    if (method === 'GET' && second !== undefined && second !== 'history' && third === undefined) {
      const d = this.docs(collection).find((x) => x.identifier === decodeURIComponent(second));
      if (d === undefined || d.isValid === false) return this.json(404, { status: 404 });
      return this.json(200, { status: 200, result: d });
    }
    if (method === 'GET' && second === 'history' && third !== undefined) {
      const since = Number(third);
      const limit = Number(url.searchParams.get('limit') ?? 1000);
      const result = this.docs(collection)
        .filter((d) => d.srvModified > since)
        .sort((a, b) => a.srvModified - b.srvModified)
        .slice(0, limit);
      return this.json(200, { status: 200, result });
    }
    if (method === 'GET' && second === undefined) {
      let result = this.docs(collection).filter((d) => d.isValid !== false);
      const desc = url.searchParams.get('sort$desc');
      if (desc !== null) {
        result = [...result].sort((a, b) => Number(b[desc]) - Number(a[desc]));
      }
      const limit = url.searchParams.get('limit');
      if (limit !== null) result = result.slice(0, Number(limit));
      return this.json(200, { status: 200, result });
    }
    return this.json(404, { status: 404 });
  };
}
