import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, summarizeDeviceStatus } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  directionFor,
  Engine,
  utcOffsetMinutes,
  type ApplyResult,
  type PhantomEvent,
  type Simulation,
} from '../src/engine.js';
import { NightscoutClient } from '../src/nightscout.js';
import { NightscoutLink } from '../src/nightscout-link.js';
import { JsonStore } from '../src/storage.js';
import { FakeNightscout } from './fake-nightscout.js';

/** A test patient that reads out a scripted series and remembers what it was told. */
class ScriptedSimulation implements Simulation {
  readonly ready = true;
  applied: PhantomEvent[] = [];
  constructor(private values: number[]) {}
  reset(): void {
    // scripted
  }
  apply(e: PhantomEvent): ApplyResult {
    this.applied.push(e);
    return { applied: true, modelId: `m${this.applied.length}` };
  }
  step(): { sgv: number } | undefined {
    const v = this.values.shift();
    return v === undefined ? undefined : { sgv: v };
  }
}

describe('helpers', () => {
  it('turns a rate of change into a trend arrow', () => {
    expect(directionFor(0)).toBe('Flat');
    expect(directionFor(1.5)).toBe('FortyFiveUp');
    expect(directionFor(-2.5)).toBe('SingleDown');
    expect(directionFor(4)).toBe('DoubleUp');
    expect(directionFor(NaN)).toBe('NOT COMPUTABLE');
  });

  it('computes utcOffset in minutes, with daylight saving', () => {
    expect(utcOffsetMinutes('UTC', Date.UTC(2026, 6, 1))).toBe(0);
    expect(utcOffsetMinutes('Europe/London', Date.UTC(2026, 0, 15))).toBe(0);
    expect(utcOffsetMinutes('Europe/London', Date.UTC(2026, 6, 15))).toBe(60);
    expect(utcOffsetMinutes('America/New_York', Date.UTC(2026, 11, 4, 12))).toBe(-300);
    expect(utcOffsetMinutes('Asia/Kolkata', Date.UTC(2026, 11, 4, 12, 0, 30))).toBe(330);
  });

  it('summarizes an AndroidAPS device status', () => {
    const s = summarizeDeviceStatus({
      identifier: 'x',
      srvModified: 1,
      created_at: '2026-12-04T10:00:00Z',
      openaps: {
        iob: { iob: 1.25 },
        suggested: { COB: 20, eventualBG: 140, reason: 'COB: 20' },
        enacted: { rate: 0.8 },
      },
    });
    expect(s).toMatchObject({ iob: 1.25, cob: 20, eventualBG: 140, enactedRate: 0.8 });
    expect(s['date']).toBe(Date.parse('2026-12-04T10:00:00Z'));
  });
});

describe('engine and REST API', () => {
  let dir: string;
  let ns: FakeNightscout;
  let store: JsonStore;
  let link: NightscoutLink;
  let sim: ScriptedSimulation;
  let engine: Engine;
  let app: FastifyInstance;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'phantom-'));
    store = new JsonStore(dir);
    await store.init();
    ns = new FakeNightscout();
    ns.clock = Date.now();
    const client = new NightscoutClient(new URL('https://ns.example.com'), ns.token, ns.fetch);
    link = new NightscoutLink(client, store);
    sim = new ScriptedSimulation([100, 108, 120]);
    engine = new Engine(store, link, sim, 'Europe/London');
    await engine.load();
    const config = loadConfig(
      { NIGHTSCOUT_URL: 'https://ns.example.com', NIGHTSCOUT_TOKEN: ns.token, DATA_DIR: dir },
      '/nonexistent',
    );
    app = await buildApp(config, engine, { logger: false });
  });
  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('produces nothing while paused', async () => {
    await engine.tick(Date.now());
    expect(engine.getReadings()).toHaveLength(0);
    expect(ns.docs('entries')).toHaveLength(0);
  });

  it('uploads a reading every tick once started, with a trend arrow', async () => {
    await app.inject({ method: 'POST', url: '/api/simulation/start' });
    const t = Date.now() - 15 * 60_000;
    for (let i = 0; i < 3; i++) await engine.tick(t + i * 5 * 60_000);
    const entries = ns.docs('entries');
    expect(entries.map((e) => e['sgv'])).toEqual([100, 108, 120]);
    expect(entries.map((e) => e['direction'])).toEqual(['NONE', 'FortyFiveUp', 'SingleUp']);
    expect(entries[0]).toMatchObject({
      type: 'sgv',
      app: 'phantom',
      device: 'Dexcom G6',
      simulated: true,
    });

    const state = (await app.inject({ url: '/api/state' })).json<{
      latest: { sgv: number };
      running: boolean;
    }>();
    expect(state.running).toBe(true);
    expect(state.latest.sgv).toBe(120);
  });

  it('takes many actions at once without failing a save', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        app.inject({
          method: 'POST',
          url: i % 2 === 0 ? '/api/actions/carbs' : '/api/actions/meal',
          payload: { params: { grams: 10 + i } },
        }),
      ),
    );
    expect(results.map((r) => r.statusCode)).toEqual(Array(20).fill(201));
    expect(engine.getEvents(0)).toHaveLength(20);
  });

  it('writes announced carbs to Nightscout and keeps unannounced carbs to itself', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/actions/meal',
      payload: { params: { grams: 45 } },
    });
    expect(res.statusCode).toBe(201);
    const announced = res.json<PhantomEvent>();
    expect(announced.nightscoutId).toBeDefined();
    expect(announced.modelId).toBe('m1');
    expect(ns.docs('treatments')[0]).toMatchObject({
      eventType: 'Carb Correction',
      carbs: 45,
      app: 'phantom',
    });

    const hidden = await app.inject({
      method: 'POST',
      url: '/api/actions/carbs',
      payload: { params: { grams: 30 } },
    });
    expect(hidden.statusCode).toBe(201);
    expect(ns.docs('treatments')).toHaveLength(1);
    expect(sim.applied.map((e) => e.kind)).toEqual(['meal', 'carbs']);

    const events = (await app.inject({ url: '/api/events' })).json<PhantomEvent[]>();
    expect(events.map((e) => [e.kind, e.announced])).toEqual([
      ['meal', true],
      ['carbs', false],
    ]);
  });

  it('refuses unknown actions and bad parameters with 400', async () => {
    const unknown = await app.inject({ method: 'POST', url: '/api/actions/teleport' });
    expect(unknown.statusCode).toBe(400);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/actions/exercise',
      payload: { params: { minutes: -5 } },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json<{ error: string }>().error).toContain('minutes');
  });

  it('reads and changes settings, and saves them', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { nightscout: { deviceName: 'Bench' }, simulation: { seed: 7 } },
    });
    expect(put.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/settings' })).json()).toMatchObject({
      simulation: { seed: 7 },
      nightscout: { deviceName: 'Bench' },
    });
    expect(await store.read('settings')).toMatchObject({ simulation: { seed: 7 } });
    const bad = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { simulation: { speed: 10 } },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('shows what the loop did in the history', async () => {
    ns.insert('treatments', { eventType: 'SMB', insulin: 0.4, isSMB: true, date: Date.now() });
    ns.insert('devicestatus', {
      date: Date.now(),
      openaps: { iob: { iob: 0.9 }, suggested: { COB: 0 } },
    });
    await engine.tick(Date.now());
    const h = (await app.inject({ url: '/api/history?hours=3' })).json<{
      loop: { treatments: { insulin: number }[]; devicestatus: { iob: number }[] };
    }>();
    expect(h.loop.treatments[0]?.insulin).toBe(0.4);
    expect(h.loop.devicestatus[0]?.iob).toBe(0.9);
  });

  it('lists the action catalogue and checks Nightscout', async () => {
    const actions = (await app.inject({ url: '/api/actions' })).json<{ kind: string }[]>();
    expect(actions.map((a) => a.kind)).toContain('carbs');
    const check = (await app.inject({ method: 'POST', url: '/api/nightscout/check' })).json<{
      serverVersion: string;
    }>();
    expect(check.serverVersion).toBe('15.0.0');
  });

  it('says no to cancelling what a patient without cancel cannot cancel', async () => {
    expect(await engine.cancel('e1')).toBe(false);
  });
});
