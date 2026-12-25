import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { NightscoutClient } from '../src/nightscout.js';
import { NightscoutLink } from '../src/nightscout-link.js';
import { PatientSimulation } from '../src/patient.js';
import { SEED_DEVICE, SeedService, type SeedOptions } from '../src/seed.js';
import { JsonStore } from '../src/storage.js';
import { FakeNightscout, type FakeDoc } from './fake-nightscout.js';

const BASE = 'https://ns.example.com';
const MIN = 60_000;
const DAY = 1440 * MIN;
/** A fixed "now", on no particular grid. */
const NOW = Date.UTC(2026, 11, 4, 18, 3, 17);

interface Bench {
  ns: FakeNightscout;
  store: JsonStore;
  client: NightscoutClient;
  dir: string;
  service: (opts?: Partial<SeedOptions> & { client?: NightscoutClient }) => SeedService;
}

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function bench(): Promise<Bench> {
  const dir = await mkdtemp(path.join(tmpdir(), 'phantom-seed-'));
  dirs.push(dir);
  const store = new JsonStore(dir);
  await store.init();
  const ns = new FakeNightscout();
  ns.clock = NOW;
  const client = new NightscoutClient(new URL(BASE), ns.token, ns.fetch, () => NOW);
  const service = (opts: Partial<SeedOptions> & { client?: NightscoutClient } = {}): SeedService =>
    new SeedService(opts.client ?? client, store, {
      timeZone: 'America/Chicago',
      password: 's3cret',
      source: () => ({ seed: 7, preset: 'adult-average' }),
      pauseMs: 0,
      backoffMs: 0,
      now: () => NOW,
      ...opts,
    });
  return { ns, store, client, dir, service };
}

/** A client whose nth v1 calls (counted from 1) answer with `status`. */
function failingClient(ns: FakeNightscout, calls: number[], status: number): NightscoutClient {
  let n = 0;
  const f: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname.endsWith('/api/v1/entries') && calls.includes(++n)) {
      return new Response(JSON.stringify({ status, message: 'boom' }), { status });
    }
    return ns.fetch(input, init);
  };
  return new NightscoutClient(new URL(BASE), ns.token, f, () => NOW);
}

/** A live reading, as Phantom's link writes them. */
function live(ns: FakeNightscout, date: number, sgv = 110): void {
  ns.insert('entries', { type: 'sgv', sgv, date, device: 'Dexcom G6', app: 'phantom' });
}

const seeded = (ns: FakeNightscout): FakeDoc[] =>
  ns.docs('entries').filter((d) => d['device'] === SEED_DEVICE);

describe('the seed offer', () => {
  it('offers a fresh Nightscout a seed', async () => {
    const { service } = await bench();
    const offer = await service().offer();
    expect(offer).toMatchObject({
      offer: true,
      reason: 'Nightscout has no glucose history yet',
      earliestEntry: null,
      entryDays: 0,
      suggestedDays: 28,
      seeded: false,
      passwordSet: true,
    });
  });

  it('offers one with a couple of days of readings, and suggests the rest of four weeks', async () => {
    const { ns, service } = await bench();
    live(ns, NOW - 2.5 * DAY);
    live(ns, NOW - MIN);
    const offer = await service().offer();
    expect(offer.offer).toBe(true);
    expect(offer.entryDays).toBe(2.5);
    expect(offer.earliestEntry).toBe(NOW - 2.5 * DAY);
    expect(offer.suggestedDays).toBe(25);
  });

  it('does not offer one with a week or more of history', async () => {
    const { ns, service } = await bench();
    live(ns, NOW - 9 * DAY);
    const offer = await service().offer();
    expect(offer.offer).toBe(false);
    expect(offer.reason).toBe('Nightscout already has 9 days of glucose history');
  });

  it('does not offer one without Nightscout', async () => {
    const { store } = await bench();
    const s = new SeedService(undefined, store, {
      timeZone: 'UTC',
      password: 'x',
      source: () => ({ seed: 1, preset: 'adult-average' }),
    });
    expect(await s.offer()).toMatchObject({ offer: false, reason: 'Nightscout is not set up' });
  });
});

describe('seeding', () => {
  it('writes weeks of readings in day-sized v1 batches, ending before the first real one', async () => {
    const { ns, service } = await bench();
    const first = NOW - 2 * DAY + 3 * MIN + 41_000; // off the 5-minute grid
    live(ns, first);
    const s = service();
    const started = await s.start(28);
    expect(started.running).toBe(true);
    await s.settled();
    const st = s.status();
    expect(st).toMatchObject({ running: false, state: 'done', error: null, days: 28 });
    expect(st.done).toBe(st.total);
    expect(st.stats?.inRange).toBeGreaterThan(50);

    const docs = seeded(ns);
    expect(docs).toHaveLength(st.total);
    expect(docs.length).toBeGreaterThan(7800);
    // A day (288 readings) a call at most, and nothing through v3's one-a-call create.
    expect(ns.v1Calls).toBe(Math.ceil(st.total / 288));
    expect(
      ns.requests.filter((r) => r.method === 'POST' && r.url.pathname.includes('/v3/')),
    ).toEqual([]);

    const dates = docs.map((d) => d['date'] as number);
    const last = Math.max(...dates);
    expect(last).toBeLessThanOrEqual(first - 5 * MIN);
    expect(first - last).toBeLessThan(10 * MIN);
    expect(Math.min(...dates)).toBeGreaterThanOrEqual(last - 28 * DAY);
    for (const d of docs) {
      expect((d['date'] as number) % (5 * MIN)).toBe(0);
      expect(d['type']).toBe('sgv');
      expect(d['app']).toBe('phantom');
      expect(d['sgv']).toBeGreaterThanOrEqual(40);
      expect(d['sgv']).toBeLessThanOrEqual(400);
    }
    // Local time, so Nightscout keeps the right utcOffset: Chicago in December is UTC−6.
    expect(docs[0]?.['utcOffset']).toBe(-360);
    expect(String(docs[0]?.['dateString'])).toMatch(/-06:00$/);
    // Only glucose: no treatments or device statuses.
    expect(ns.docs('treatments')).toEqual([]);
    expect(ns.docs('devicestatus')).toEqual([]);

    // Once seeded, Nightscout is not offered another.
    const offer = await s.offer();
    expect(offer).toMatchObject({ offer: false, seeded: true });
  });

  it('gives the same entries when run again, adding no copies', async () => {
    const { ns, service } = await bench();
    live(ns, NOW - 3 * MIN);
    const s = service();
    await s.start(3);
    await s.settled();
    const once = seeded(ns).map((d) => [d['date'], d['sgv']]);
    await s.start(3);
    await s.settled();
    const twice = seeded(ns).map((d) => [d['date'], d['sgv']]);
    expect(twice).toEqual(once);
    // The live reading is untouched.
    expect(ns.docs('entries').filter((d) => d['device'] === 'Dexcom G6')).toHaveLength(1);
  });

  it('needs PHANTOM_PASSWORD set', async () => {
    const { service } = await bench();
    await expect(service({ password: undefined }).start(7)).rejects.toThrow(/PHANTOM_PASSWORD/);
  });

  it('refuses a length outside 1 to 28 days', async () => {
    const { service } = await bench();
    await expect(service().start(29)).rejects.toThrow(/1 to 28/);
    await expect(service().start(0)).rejects.toThrow(/1 to 28/);
  });

  it('waits and tries again when Nightscout is busy', async () => {
    const { ns, service } = await bench();
    // The second to fourth batch calls answer 503.
    const s = service({ client: failingClient(ns, [2, 3, 4], 503), batchSize: 100 });
    await s.start(2);
    await s.settled();
    expect(s.status()).toMatchObject({ state: 'done', error: null });
    expect(seeded(ns)).toHaveLength(s.status().total);
  });

  it('stops on a refusal, and carries on from there when started again', async () => {
    const { ns, store } = await bench();
    // The third batch is refused.
    const s = new SeedService(failingClient(ns, [3], 400), store, {
      timeZone: 'UTC',
      password: 's3cret',
      source: () => ({ seed: 7, preset: 'adult-average' }),
      batchSize: 100,
      pauseMs: 0,
      now: () => NOW,
    });
    await s.start(2);
    await s.settled();
    const failed = s.status();
    expect(failed.state).toBe('error');
    expect(failed.error).toMatch(/HTTP 400/);
    expect(failed.done).toBe(200);
    const callsBefore = ns.v1Calls;
    await s.start(2);
    await s.settled();
    const st = s.status();
    expect(st.state).toBe('done');
    expect(seeded(ns)).toHaveLength(st.total);
    // It resumed from where it stopped rather than from the start.
    expect(ns.v1Calls - callsBefore).toBe(Math.ceil((st.total - failed.done) / 100));
  });

  it('carries on after a restart', async () => {
    const { ns, store, client, service } = await bench();
    live(ns, NOW - 3 * MIN);
    const s = service({ batchSize: 288, pauseMs: 50 });
    await s.start(5);
    // Stop after the first batch, as a restart would.
    while (s.status().done === 0) await new Promise((r) => setTimeout(r, 5));
    await s.stop();
    const part = s.status();
    expect(part.state).toBe('running');
    expect(part.done).toBeLessThan(part.total);

    const again = new SeedService(client, store, {
      timeZone: 'America/Chicago',
      password: 's3cret',
      source: () => ({ seed: 99, preset: 'teen' }), // what is running now does not change the saved plan
      pauseMs: 0,
      now: () => NOW,
    });
    await again.load();
    await again.settled();
    expect(again.status()).toMatchObject({ state: 'done', done: part.total, total: part.total });
    const docs = seeded(ns);
    expect(docs).toHaveLength(part.total);
    expect(new Set(docs.map((d) => d['seed']))).toEqual(new Set([7]));
  });

  it('removes every seeded entry, old ones too, and nothing else', async () => {
    const { ns, service } = await bench();
    live(ns, NOW - 3 * MIN);
    const s = service();
    // Longer than the few days a v1 query without a date reaches.
    await s.start(10);
    await s.settled();
    const total = s.status().total;
    expect(await s.remove()).toEqual({ removed: total });
    expect(seeded(ns)).toEqual([]);
    expect(ns.docs('entries')).toHaveLength(1);
    expect(s.status()).toMatchObject({ state: 'idle', total: 0 });
    expect((await s.offer()).offer).toBe(true);
  });
});

describe("seeding with the model's dose effects", () => {
  it('seeds the history of the patient as it is set', async () => {
    const sgvs = async (doseEffects: boolean): Promise<unknown[]> => {
      const { ns, service } = await bench();
      const s = service({ source: () => ({ seed: 7, preset: 'adult-average', doseEffects }) });
      await s.start(2);
      await s.settled();
      expect(s.status()).toMatchObject({ state: 'done', error: null });
      return seeded(ns).map((d) => d['sgv']);
    };
    const { ns, service } = await bench();
    const plain = service();
    await plain.start(2);
    await plain.settled();
    const before = seeded(ns).map((d) => d['sgv']);
    expect(await sgvs(false)).toEqual(before);
    expect(await sgvs(true)).not.toEqual(before);
  }, 60_000);
});

describe('the seed routes', () => {
  async function app(
    password: string | undefined,
    makeClient?: (ns: FakeNightscout) => NightscoutClient,
  ): Promise<{
    app: Awaited<ReturnType<typeof buildApp>>;
    ns: FakeNightscout;
    seed: SeedService;
  }> {
    const { ns, store, client, dir, service } = await bench();
    const link = new NightscoutLink(client, store);
    const engine = new Engine(store, link, new PatientSimulation('UTC'), 'UTC');
    await engine.load();
    const seed = service(
      makeClient === undefined ? { password } : { password, client: makeClient(ns) },
    );
    const env: Record<string, string> = {
      NIGHTSCOUT_URL: BASE,
      NIGHTSCOUT_TOKEN: ns.token,
      DATA_DIR: dir,
    };
    if (password !== undefined) env['PHANTOM_PASSWORD'] = password;
    const a = await buildApp(loadConfig(env, '/nonexistent'), engine, { logger: false, seed });
    return { app: a, ns, seed };
  }

  it('offers, seeds, reports and removes, behind the password', async () => {
    const { app: a, ns, seed } = await app('s3cret');
    const auth = { authorization: 'Bearer s3cret' };
    expect((await a.inject({ method: 'GET', url: '/api/nightscout/seed' })).statusCode).toBe(401);

    const offer = await a.inject({ method: 'GET', url: '/api/nightscout/seed', headers: auth });
    expect(offer.json()).toMatchObject({ offer: true, suggestedDays: 28 });

    const bad = await a.inject({
      method: 'POST',
      url: '/api/nightscout/seed',
      headers: auth,
      payload: { days: 40 },
    });
    expect(bad.statusCode).toBe(400);

    const post = await a.inject({
      method: 'POST',
      url: '/api/nightscout/seed',
      headers: auth,
      payload: { days: 2 },
    });
    expect(post.statusCode).toBe(202);
    expect(post.json()).toMatchObject({ running: true, days: 2 });
    await seed.settled();

    const status = await a.inject({
      method: 'GET',
      url: '/api/nightscout/seed/status',
      headers: auth,
    });
    expect(status.json()).toMatchObject({ running: false, state: 'done', error: null });
    expect(status.json().done).toBe(status.json().total);

    const del = await a.inject({ method: 'DELETE', url: '/api/nightscout/seed', headers: auth });
    expect(del.json()).toEqual({ removed: status.json().total });
    expect(seeded(ns)).toEqual([]);
    await a.close();
  });

  it('starts with the suggested length when none is given', async () => {
    const { app: a, seed } = await app('s3cret');
    const post = await a.inject({
      method: 'POST',
      url: '/api/nightscout/seed',
      headers: { authorization: 'Bearer s3cret' },
    });
    expect(post.statusCode).toBe(202);
    expect(post.json().days).toBe(28);
    await seed.settled();
    await a.close();
  });

  it('passes on a refusal from Nightscout as a 502', async () => {
    const { app: a } = await app('s3cret', (ns) => failingClient(ns, [1], 403));
    const del = await a.inject({
      method: 'DELETE',
      url: '/api/nightscout/seed',
      headers: { authorization: 'Bearer s3cret' },
    });
    expect(del.statusCode).toBe(502);
    expect(del.json().error).toMatch(/HTTP 403/);
    await a.close();
  });

  it('refuses to seed without a password', async () => {
    const { app: a } = await app(undefined);
    const post = await a.inject({
      method: 'POST',
      url: '/api/nightscout/seed',
      payload: { days: 2 },
    });
    expect(post.statusCode).toBe(409);
    expect(post.json().error).toMatch(/PHANTOM_PASSWORD/);
    await a.close();
  });
});
