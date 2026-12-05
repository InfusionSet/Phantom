import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Doc } from '@phantom/clientcontrol';
import { FakeMaster, type MasterSide } from '../../clientcontrol/test/fake-master.js';
import { AapsService } from '../src/aaps.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { Engine, type Simulation } from '../src/engine.js';
import { NightscoutClient } from '../src/nightscout.js';
import { NightscoutLink } from '../src/nightscout-link.js';
import { JsonStore } from '../src/storage.js';
import { FakeNightscout } from './fake-nightscout.js';

const BASE = 'https://ns.example.com';

/**
 * These tests never use the patient, so the engine gets one that does nothing: fitting the real
 * patient takes long enough on a busy machine to trip the 5 s test limit.
 */
const idle: Simulation = {
  ready: true,
  reset: () => undefined,
  apply: () => ({ applied: false }),
  step: () => undefined,
};

/** The fake main phone, reading and writing the fake Nightscout's settings collection. */
function masterSide(ns: FakeNightscout): MasterSide {
  return {
    put: async (id, doc) => {
      ns.upsert('settings', id, doc);
    },
    remove: (id) => {
      const docs = ns.docs('settings');
      const i = docs.findIndex((d) => d.identifier === id);
      if (i >= 0) docs.splice(i, 1);
    },
    onWrite: (l) =>
      ns.listeners.push((collection, id, doc) => {
        if (collection === 'settings') l(id, doc as Doc);
      }),
  };
}

interface Bench {
  app: FastifyInstance;
  ns: FakeNightscout;
  master: FakeMaster;
  aaps: AapsService;
  dir: string;
}

async function bench(password?: string): Promise<Bench> {
  const dir = await mkdtemp(path.join(tmpdir(), 'phantom-aaps-'));
  const store = new JsonStore(dir);
  await store.init();
  const ns = new FakeNightscout();
  ns.clock = Date.now();
  const client = new NightscoutClient(new URL(BASE), ns.token, ns.fetch);
  const link = new NightscoutLink(client, store);
  const engine = new Engine(store, link, idle, 'UTC');
  await engine.load();
  const aaps = new AapsService(client, new URL(BASE), store, password, {
    clientFor: (token) => new NightscoutClient(new URL(BASE), token, ns.fetch),
    pollMs: 5,
    pinRounds: 1000,
  });
  await aaps.load();
  const env: Record<string, string> = {
    NIGHTSCOUT_URL: BASE,
    NIGHTSCOUT_TOKEN: ns.token,
    DATA_DIR: dir,
  };
  if (password !== undefined) env['PHANTOM_PASSWORD'] = password;
  const app = await buildApp(loadConfig(env, '/nonexistent'), engine, { logger: false, aaps });
  const master = new FakeMaster(masterSide(ns));
  return { app, ns, master, aaps, dir };
}

let current: Bench | undefined;
afterEach(async () => {
  if (current !== undefined) {
    await current.app.close();
    await rm(current.dir, { recursive: true, force: true });
    current = undefined;
  }
});

const PW = { authorization: 'Bearer s3cret' };

describe('AndroidAPS commands, not paired', () => {
  it('writes plain records, and refuses what has no record form', async () => {
    const { app, ns } = (current = await bench());
    const status = (await app.inject({ url: '/api/aaps' })).json<{
      setup: string;
      missing: string[];
    }>();
    expect(status.setup).toBe('records');
    expect(status.missing.join(' ')).toContain('PHANTOM_PASSWORD');

    const carbs = await app.inject({ method: 'POST', url: '/api/aaps/carbs?grams=25&minutes=60' });
    expect(carbs.json()).toMatchObject({ ok: true, via: 'record' });
    expect(ns.docs('treatments')[0]).toMatchObject({
      eventType: 'Carb Correction',
      carbs: 25,
      duration: 60,
      app: 'phantom',
    });

    const tt = await app.inject({
      method: 'POST',
      url: '/api/aaps/temp-target?target=140&minutes=45&reason=Activity',
    });
    expect(tt.statusCode).toBe(200);
    expect(ns.docs('treatments')[1]).toMatchObject({
      eventType: 'Temporary Target',
      targetBottom: 140,
      duration: 45,
      reason: 'Activity',
    });

    const mode = await app.inject({
      method: 'POST',
      url: '/api/aaps/loop-mode?mode=disconnected&minutes=30',
    });
    expect(ns.docs('treatments')[2]).toMatchObject({ eventType: 'OpenAPS Offline', duration: 30 });
    expect(mode.json()).toMatchObject({ via: 'record' });

    for (const url of [
      '/api/aaps/carbs?grams=10&via=signed',
      '/api/aaps/bolus?units=1',
      '/api/aaps/temp-basal?rate=1&minutes=30',
      '/api/aaps/ping',
      '/api/aaps/control/arm?minutes=10',
    ]) {
      expect((await app.inject({ method: 'POST', url })).statusCode, url).toBe(409);
    }
    expect(
      (await app.inject({ method: 'POST', url: '/api/aaps/loop-mode?mode=sideways' })).statusCode,
    ).toBe(400);
  });
});

describe('the password lock', () => {
  it('asks for the password everywhere but health, and gives the page a cookie', async () => {
    const { app } = (current = await bench('s3cret'));
    expect((await app.inject({ url: '/api/health' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/state' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/state', headers: PW })).statusCode).toBe(200);
    expect(
      (await app.inject({ url: '/api/state', headers: { authorization: 'Bearer nope' } }))
        .statusCode,
    ).toBe(401);
    expect((await app.inject({ url: '/api/auth' })).json()).toEqual({ required: true, ok: false });

    const bad = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { password: 'guess' },
    });
    expect(bad.statusCode).toBe(401);
    const login = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { password: 's3cret' },
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0] ?? '';
    expect(cookie).toMatch(/^phantom_session=[0-9a-f]{64}$/);
    expect((await app.inject({ url: '/api/state', headers: { cookie } })).statusCode).toBe(200);
  });
});

describe('AndroidAPS commands, paired by PIN', () => {
  async function paired(role = 'Caregiver'): Promise<Bench> {
    const b = (current = await bench('s3cret'));
    const { pin } = await b.master.offer(role);
    const res = await b.app.inject({
      method: 'POST',
      url: '/api/aaps/pair',
      headers: PW,
      payload: { pin },
    });
    expect(res.json()).toMatchObject({ ok: true, via: 'signed' });
    return b;
  }

  it('pairs, then signs what it used to write as records', async () => {
    const { app, ns, master } = await paired();
    const status = (await app.inject({ url: '/api/aaps', headers: PW })).json<{
      setup: string;
      pairing: { role: string; confirmed: boolean };
    }>();
    expect(status).toMatchObject({
      setup: 'signed',
      pairing: { role: 'Caregiver', confirmed: true },
    });

    const tt = await app.inject({
      method: 'POST',
      url: '/api/aaps/temp-target?target=150&minutes=30',
      headers: PW,
    });
    expect(tt.json()).toMatchObject({ ok: true, via: 'signed', commit: { status: 'Ok' } });
    const batch = master.received.find((m) => m.type === 'batch_prepare')?.payload;
    expect(batch).toEqual({
      type: 'batch_prepare',
      actions: [
        { type: 'temp_target', reason: 'Custom', lowMgdl: 150, highMgdl: 150, durationMinutes: 30 },
      ],
    });
    expect(ns.docs('treatments')).toHaveLength(0);

    // A record can still be asked for by name.
    const rec = await app.inject({
      method: 'POST',
      url: '/api/aaps/carbs?grams=10&via=record',
      headers: PW,
    });
    expect(rec.json()).toMatchObject({ via: 'record' });
  });

  it('delivers insulin only while armed, and previews without arming', async () => {
    const { app, master } = await paired();
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/aaps/bolus?units=1',
      headers: PW,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json<{ error: string }>().error).toContain('armed');

    const preview = await app.inject({
      method: 'POST',
      url: '/api/aaps/bolus?units=1&preview=true',
      headers: PW,
    });
    expect(preview.json()).toMatchObject({ ok: true, preview: { lines: [{ role: 'NORMAL' }] } });
    expect(master.received.filter((m) => m.type === 'bolus_commit')).toHaveLength(0);

    await app.inject({ method: 'POST', url: '/api/aaps/control/arm?minutes=15', headers: PW });
    const bolus = await app.inject({
      method: 'POST',
      url: '/api/aaps/bolus?units=1.5',
      headers: PW,
    });
    expect(bolus.json()).toMatchObject({ ok: true, commit: { status: 'Ok' } });
    expect(master.received.filter((m) => m.type === 'bolus_commit')).toHaveLength(1);

    const tb = await app.inject({
      method: 'POST',
      url: '/api/aaps/temp-basal?rate=0.5&minutes=30',
      headers: PW,
    });
    expect(tb.json()).toMatchObject({ ok: true });

    await app.inject({ method: 'POST', url: '/api/aaps/control/disarm', headers: PW });
    const after = await app.inject({ method: 'POST', url: '/api/aaps/bolus?units=1', headers: PW });
    expect(after.statusCode).toBe(409);
  });

  it("passes on AndroidAPS's refusal", async () => {
    const { app } = await paired('MealAssistant');
    const r = await app.inject({
      method: 'POST',
      url: '/api/aaps/loop-mode?mode=open',
      headers: PW,
    });
    expect(r.json()).toMatchObject({ ok: false, prepare: { reason: 'NotAllowedForRole' } });
  });

  it('forgets the pairing', async () => {
    const { app } = await paired();
    await app.inject({ method: 'POST', url: '/api/aaps/unpair', headers: PW });
    const s = (await app.inject({ url: '/api/aaps', headers: PW })).json<{ setup: string }>();
    expect(s.setup).toBe('records');
  });
});
