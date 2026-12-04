import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NightscoutClient, NightscoutError, type SgvEntry } from '../src/nightscout.js';
import { NightscoutLink } from '../src/nightscout-link.js';
import { JsonStore } from '../src/storage.js';
import { FakeNightscout } from './fake-nightscout.js';

const BASE = new URL('https://ns.example.com/');

function sgv(date: number, value: number): SgvEntry {
  return {
    type: 'sgv',
    sgv: value,
    date,
    dateString: new Date(date).toISOString(),
    direction: 'Flat',
    device: 'Phantom',
    app: 'Phantom',
    utcOffset: 0,
  };
}

describe('NightscoutClient (v3)', () => {
  let ns: FakeNightscout;
  let client: NightscoutClient;
  beforeEach(() => {
    ns = new FakeNightscout();
    client = new NightscoutClient(BASE, ns.token, ns.fetch, () => ns.clock);
  });

  it('exchanges the access token for a JWT and sends it as a Bearer header', async () => {
    const s = await client.status();
    expect(s.apiPermissions.entries).toBe('crud');
    const [auth, call] = ns.requests;
    expect(auth?.url.pathname).toBe(`/api/v2/authorization/request/${ns.token}`);
    expect(call?.auth).toBe('Bearer jwt-1');
    // The token itself never goes to a v3 URL.
    expect(call?.url.href).not.toContain(ns.token);
  });

  it('reuses the JWT across calls', async () => {
    await client.status();
    await client.lastModified();
    expect(ns.jwtCount).toBe(1);
  });

  it('gets a new JWT once when Nightscout answers 401', async () => {
    await client.status();
    ns.expireJwts();
    await client.status();
    expect(ns.jwtCount).toBe(2);
  });

  it('reports a refused token plainly', async () => {
    const bad = new NightscoutClient(BASE, 'wrong-token', ns.fetch);
    await expect(bad.status()).rejects.toThrow(/refused the access token/);
  });

  it('keeps a sub-path in the base URL', () => {
    const c = new NightscoutClient(new URL('https://host/ns'), 't', ns.fetch);
    expect(c.url('/api/v3/entries').href).toBe('https://host/ns/api/v3/entries');
  });

  it('creates documents and reads them back through history and search', async () => {
    const created = await client.create('treatments', { eventType: 'Note', date: 1 });
    expect(created.identifier).toBe('id-treatments-1');
    const changes = await client.history('treatments', 0);
    expect(changes.map((d) => d.identifier)).toEqual(['id-treatments-1']);
    ns.insert('profile', { date: 10, defaultProfile: 'A' });
    ns.insert('profile', { date: 20, defaultProfile: 'B' });
    expect((await client.latestProfile())?.['defaultProfile']).toBe('B');
  });

  it('turns HTTP errors into NightscoutError with the server message', async () => {
    await client.status();
    ns.failNext = { status: 500, count: 1 };
    const err = await client.lastModified().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NightscoutError);
    expect((err as NightscoutError).status).toBe(500);
    expect((err as Error).message).toContain('boom');
  });
});

describe('NightscoutLink', () => {
  let dir: string;
  let ns: FakeNightscout;
  let store: JsonStore;
  let link: NightscoutLink;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'phantom-'));
    store = new JsonStore(dir);
    await store.init();
    ns = new FakeNightscout();
    const client = new NightscoutClient(BASE, ns.token, ns.fetch, () => ns.clock);
    link = new NightscoutLink(client, store, () => ns.clock);
    await link.load();
  });
  afterEach(async () => rm(dir, { recursive: true, force: true }));

  it('uploads queued readings in order', async () => {
    const t = ns.clock;
    await link.enqueue([sgv(t - 600_000, 100), sgv(t - 300_000, 110)]);
    expect(await link.flush()).toBe(2);
    expect(ns.docs('entries').map((d) => d['sgv'])).toEqual([100, 110]);
    expect(link.getStatus().queued).toBe(0);
    expect(link.getStatus().lastUploadAt).not.toBeNull();
  });

  it('keeps unsent readings through a failure and a restart', async () => {
    await link.check();
    const t = ns.clock;
    await link.enqueue([sgv(t - 600_000, 100), sgv(t - 300_000, 110)]);
    ns.failNext = { status: 503, count: 1 };
    expect(await link.flush()).toBe(0);
    expect(link.getStatus().lastError?.message).toContain('503');

    const client = new NightscoutClient(BASE, ns.token, ns.fetch, () => ns.clock);
    const restarted = new NightscoutLink(client, store, () => ns.clock);
    await restarted.load();
    expect(restarted.getStatus().queued).toBe(2);
    expect(await restarted.flush()).toBe(2);
  });

  it('mirrors treatments and device status, including deletions', async () => {
    const t = ns.clock;
    const bolus = ns.insert('treatments', { eventType: 'Correction Bolus', insulin: 1, date: t });
    ns.insert('treatments', { eventType: 'Temp Basal', rate: 0.5, duration: 30, date: t });
    ns.insert('devicestatus', { device: 'openaps://phone', date: t, openaps: { iob: { iob: 1 } } });
    ns.insert('profile', { date: t, defaultProfile: 'Bench' });

    await link.pull();
    expect(link.getTreatments().map((d) => d['eventType'])).toEqual([
      'Correction Bolus',
      'Temp Basal',
    ]);
    expect(link.getDeviceStatus()).toHaveLength(1);
    expect(link.getProfile()?.['defaultProfile']).toBe('Bench');

    ns.remove('treatments', bolus.identifier);
    await link.pull();
    expect(link.getTreatments().map((d) => d['eventType'])).toEqual(['Temp Basal']);
  });

  it('skips collections that have not changed', async () => {
    ns.insert('treatments', { eventType: 'Note', date: ns.clock });
    await link.pull();
    const before = ns.requests.length;
    await link.pull();
    const paths = ns.requests.slice(before).map((r) => r.url.pathname);
    expect(paths).toEqual(['/api/v3/lastModified']);
  });

  it('does nothing without a client', async () => {
    const off = new NightscoutLink(undefined, store);
    await off.enqueue([sgv(1, 100)]);
    expect(await off.flush()).toBe(0);
    await off.pull();
    expect(off.getStatus().configured).toBe(false);
    await expect(off.createTreatment({})).rejects.toThrow(/not configured/);
  });
});
