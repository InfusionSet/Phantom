import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { Engine, type LoopInputs, type PhantomEvent } from '../src/engine.js';
import { planFromRecords } from '../src/insulin.js';
import { NightscoutClient, type StoredDoc } from '../src/nightscout.js';
import { NightscoutLink } from '../src/nightscout-link.js';
import { PatientSimulation } from '../src/patient.js';
import { DEFAULT_MODEL, DEFAULT_SETTINGS, type Settings } from '../src/settings.js';
import { JsonStore } from '../src/storage.js';
import { FakeNightscout } from './fake-nightscout.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
/** 2026-12-04 00:00 UTC: simulated minute 0 in UTC. */
const MIDNIGHT = Date.UTC(2026, 11, 4);

let n = 0;
function doc(fields: Record<string, unknown>): StoredDoc {
  n += 1;
  return { identifier: `d${n}`, srvModified: 0, ...fields };
}

describe('insulin from the loop records', () => {
  it('uses the patient basal when there is nothing else', () => {
    const plan = planFromRecords([], undefined, 0.8, 'UTC');
    expect(plan.source).toBe('patient');
    expect(plan.basalAt(MIDNIGHT)).toBe(0.8);
  });

  it('follows the profile, a profile switch and temp basals', () => {
    const profile = doc({
      defaultProfile: 'Default',
      store: {
        Default: {
          basal: [
            { time: '00:00', value: 0.5, timeAsSeconds: 0 },
            { time: '06:00', value: 1.0, timeAsSeconds: 6 * 3600 },
          ],
        },
      },
    });
    const byProfile = planFromRecords([], profile, 0.8, 'UTC');
    expect(byProfile.source).toBe('profile');
    expect(byProfile.basalAt(MIDNIGHT + 2 * HOUR)).toBe(0.5);
    expect(byProfile.basalAt(MIDNIGHT + 7 * HOUR)).toBe(1.0);

    const records = [
      doc({
        eventType: 'Profile Switch',
        date: MIDNIGHT,
        percentage: 150,
        timeshift: 0,
        profileJson: JSON.stringify({ basal: [{ time: '00:00', value: 0.6 }] }),
      }),
      doc({ eventType: 'Temp Basal', date: MIDNIGHT + HOUR, duration: 30, absolute: 2 }),
      doc({ eventType: 'Temp Basal', date: MIDNIGHT + 3 * HOUR, duration: 60, percent: -50 }),
    ];
    const plan = planFromRecords(records, profile, 0.8, 'UTC');
    expect(plan.source).toBe('profile switch');
    expect(plan.basalAt(MIDNIGHT + 10 * MIN)).toBeCloseTo(0.9);
    expect(plan.basalAt(MIDNIGHT + HOUR + 10 * MIN)).toBe(2);
    expect(plan.basalAt(MIDNIGHT + HOUR + 40 * MIN)).toBeCloseTo(0.9);
    expect(plan.basalAt(MIDNIGHT + 3 * HOUR + 5 * MIN)).toBeCloseTo(0.45);
  });

  it('stops basal while the pump is disconnected or suspended', () => {
    const plan = planFromRecords(
      [
        doc({
          eventType: 'OpenAPS Offline',
          date: MIDNIGHT + HOUR,
          duration: 60,
          reason: 'DISCONNECT_PUMP',
        }),
      ],
      undefined,
      0.8,
      'UTC',
    );
    expect(plan.basalAt(MIDNIGHT + 90 * MIN)).toBe(0);
    expect(plan.basalAt(MIDNIGHT + 2 * HOUR)).toBe(0.8);
  });

  it('counts each bolus once, spreads an extended bolus, and ignores its own records', () => {
    const plan = planFromRecords(
      [
        doc({ eventType: 'SMB', date: MIDNIGHT + 5 * MIN, insulin: 0.4, pumpId: 7 }),
        doc({ eventType: 'SMB', date: MIDNIGHT + 5 * MIN, insulin: 0.4, pumpId: 7 }),
        doc({ eventType: 'Meal Bolus', date: MIDNIGHT + 20 * MIN, insulin: 3, app: 'Phantom' }),
        doc({
          eventType: 'Combo Bolus',
          date: MIDNIGHT + HOUR,
          duration: 120,
          enteredinsulin: 2,
          insulin: 1,
        }),
      ],
      undefined,
      0.8,
      'UTC',
    );
    expect(plan.boluses(MIDNIGHT, MIDNIGHT + 2 * HOUR)).toEqual([
      { at: MIDNIGHT + 5 * MIN, units: 0.4 },
      { at: MIDNIGHT + HOUR, units: 1 },
    ]);
    expect(plan.basalAt(MIDNIGHT + 90 * MIN)).toBeCloseTo(1.8);
  });
});

function settings(model: Partial<typeof DEFAULT_MODEL> = {}, seed = 42): Settings {
  return {
    ...DEFAULT_SETTINGS,
    simulation: { running: true, seed },
    model: { ...DEFAULT_MODEL, ...model },
  };
}

const noLoop: LoopInputs = { treatments: [], profile: undefined };

/** Sensor readings every 5 minutes from `from` to `to`. */
function readings(sim: PatientSimulation, from: number, to: number, loop = noLoop): number[] {
  const out: number[] = [];
  for (let t = from; t <= to; t += 5 * MIN) {
    const r = sim.step(t, loop);
    if (r?.sgv !== undefined && r.sgv !== null) out.push(r.sgv);
  }
  return out;
}

function event(kind: string, params: Record<string, number | string>): PhantomEvent {
  return {
    id: kind,
    kind,
    label: kind,
    at: 0,
    params,
    announced: false,
    source: 'user',
    applied: false,
  };
}

describe('the patient', () => {
  const quiet = settings({ level: 'off', deterministic: true });

  it('stays level on its own basal when nothing happens', () => {
    const sim = new PatientSimulation('UTC');
    sim.reset(quiet, MIDNIGHT);
    const r = readings(sim, MIDNIGHT + 5 * MIN, MIDNIGHT + 6 * HOUR);
    expect(r.length).toBeGreaterThan(60);
    for (const v of r) expect(Math.abs(v - (r[0] ?? 0))).toBeLessThan(3);
  });

  it('rises after unannounced carbs and falls after an injection', () => {
    const sim = new PatientSimulation('UTC');
    sim.reset(quiet, MIDNIGHT);
    const base = readings(sim, MIDNIGHT + 5 * MIN, MIDNIGHT + HOUR).at(-1) ?? 0;
    sim.apply(event('carbs', { grams: 40, type: 'mixed' }), MIDNIGHT + HOUR, noLoop);
    const fed = readings(sim, MIDNIGHT + HOUR + 5 * MIN, MIDNIGHT + 3 * HOUR);
    expect(Math.max(...fed)).toBeGreaterThan(base + 60);

    const other = new PatientSimulation('UTC');
    other.reset(quiet, MIDNIGHT);
    other.apply(event('injection', { units: 2 }), MIDNIGHT + HOUR, noLoop);
    const dosed = readings(other, MIDNIGHT + HOUR + 5 * MIN, MIDNIGHT + 4 * HOUR);
    expect(Math.min(...dosed)).toBeLessThan(base - 30);
  });

  it('gives the same readings for the same seed, and others for another seed', () => {
    const run = (seed: number): number[] => {
      const sim = new PatientSimulation('UTC');
      sim.reset(settings({}, seed), MIDNIGHT);
      return readings(sim, MIDNIGHT + 5 * MIN, MIDNIGHT + 12 * HOUR);
    };
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
  });

  it('goes back and replays when a loop record arrives late', () => {
    const late = new PatientSimulation('UTC');
    late.reset(quiet, MIDNIGHT);
    const before = readings(late, MIDNIGHT + 5 * MIN, MIDNIGHT + 2 * HOUR);
    // The loop's bolus at 01:00 reaches Nightscout only at 02:00.
    const loop: LoopInputs = {
      treatments: [doc({ eventType: 'Correction Bolus', date: MIDNIGHT + HOUR, insulin: 1 })],
      profile: undefined,
    };
    const after = readings(late, MIDNIGHT + 2 * HOUR + 5 * MIN, MIDNIGHT + 3 * HOUR, loop);

    const onTime = new PatientSimulation('UTC');
    onTime.reset(quiet, MIDNIGHT);
    const all = readings(onTime, MIDNIGHT + 5 * MIN, MIDNIGHT + 3 * HOUR, loop);
    expect(after).toEqual(all.slice(-after.length));
    expect(all.at(-1)).toBeLessThan(before.at(-1) ?? 0);
  });

  it('starts drawn disturbances and lets them be cancelled', () => {
    const sim = new PatientSimulation('UTC');
    sim.reset(quiet, MIDNIGHT);
    const r = sim.apply(event('stress', { minutes: 120, severity: 0.5 }), MIDNIGHT + HOUR, noLoop);
    expect(r.modelId).toBeDefined();
    const active = (sim.disturbances() as { active: { id: string; kind: string }[] }).active;
    expect(active.map((a) => a.kind)).toEqual(['stress']);
    expect(sim.cancel(r.modelId ?? '', MIDNIGHT + HOUR + 10 * MIN, noLoop)).toBe(true);
    expect(sim.cancel(r.modelId ?? '', MIDNIGHT + HOUR + 15 * MIN, noLoop)).toBe(false);
    readings(sim, MIDNIGHT + HOUR + 15 * MIN, MIDNIGHT + 3 * HOUR);
    expect((sim.disturbances() as { active: unknown[] }).active).toEqual([]);
    expect(sim.cancel('e99', MIDNIGHT + 2 * HOUR, noLoop)).toBe(false);
  });

  it('carries on the same after a save and a load', () => {
    const s = settings({}, 3);
    const a = new PatientSimulation('UTC');
    a.reset(s, MIDNIGHT);
    readings(a, MIDNIGHT + 5 * MIN, MIDNIGHT + 4 * HOUR);
    const saved = JSON.parse(JSON.stringify(a.save())) as unknown;
    const b = new PatientSimulation('UTC');
    expect(b.load(saved, s)).toBe(true);
    const next = (sim: PatientSimulation) =>
      readings(sim, MIDNIGHT + 4 * HOUR + 5 * MIN, MIDNIGHT + 8 * HOUR);
    expect(next(b)).toEqual(next(a));
  });

  it('starts over when the patient changes', () => {
    const sim = new PatientSimulation('UTC');
    sim.reset(quiet, MIDNIGHT);
    readings(sim, MIDNIGHT + 5 * MIN, MIDNIGHT + HOUR);
    sim.configure(
      settings({ level: 'off', deterministic: true, preset: 'child' }),
      MIDNIGHT + HOUR,
      noLoop,
    );
    expect((sim.patientView() as { target: { weight: number } }).target.weight).toBe(30);
  });

  it('holds a meal back while digestion is stopped, and lets it through afterwards', () => {
    const fed = new PatientSimulation('UTC');
    fed.reset(quiet, MIDNIGHT);
    const base = readings(fed, MIDNIGHT + 5 * MIN, MIDNIGHT + HOUR).at(-1) ?? 0;
    fed.apply(event('carbs', { grams: 40, type: 'mixed' }), MIDNIGHT + HOUR, noLoop);
    const rise = Math.max(...readings(fed, MIDNIGHT + HOUR + 5 * MIN, MIDNIGHT + 3 * HOUR));
    expect(rise).toBeGreaterThan(base + 60);

    const sick = new PatientSimulation('UTC');
    sick.reset(quiet, MIDNIGHT);
    readings(sick, MIDNIGHT + 5 * MIN, MIDNIGHT + HOUR);
    const r = sick.apply(
      event('digestion', { factor: 0, minutes: 180, ramp: 0 }),
      MIDNIGHT + HOUR,
      noLoop,
    );
    expect(r.modelId).toBeDefined();
    sick.apply(event('carbs', { grams: 40, type: 'mixed' }), MIDNIGHT + HOUR, noLoop);
    const held = readings(sick, MIDNIGHT + HOUR + 5 * MIN, MIDNIGHT + 4 * HOUR);
    expect(Math.max(...held)).toBeLessThan(base + 3);
    const after = readings(sick, MIDNIGHT + 4 * HOUR + 5 * MIN, MIDNIGHT + 7 * HOUR);
    expect(Math.max(...after)).toBeGreaterThan(base + 60);
  });

  it('gives the patient dose effects only when asked', () => {
    interface View {
      parameters: { tmaxI: number; depotSlow?: number; ugCeil?: number };
    }
    const plain = new PatientSimulation('UTC');
    plain.reset(quiet, MIDNIGHT);
    const p = (plain.patientView() as View).parameters;
    expect(p.tmaxI).toBe(55);
    expect(p.depotSlow ?? 0).toBe(0);
    expect(p.ugCeil ?? 0).toBe(0);

    const dosed = new PatientSimulation('UTC');
    const on = settings({ level: 'off', deterministic: true, doseEffects: true });
    dosed.reset(on, MIDNIGHT);
    const d = (dosed.patientView() as View).parameters;
    expect(d.depotSlow).toBe(1.5);
    expect(d.ugCeil).toBe(0.035);
    // still the same person: level on its own basal
    const level = readings(dosed, MIDNIGHT + 5 * MIN, MIDNIGHT + 6 * HOUR);
    for (const v of level) expect(Math.abs(v - (level[0] ?? 0))).toBeLessThan(3);
    // and turning it on is a different patient, which starts over
    plain.configure(on, MIDNIGHT + HOUR, noLoop);
    expect((plain.patientView() as View).parameters.depotSlow).toBe(1.5);
  });

  it('keeps the key of a patient saved before dose effects existed', () => {
    const sim = new PatientSimulation('UTC');
    sim.reset(quiet, MIDNIGHT);
    expect(sim.save().key).toBe(JSON.stringify(['adult-average', 'rapid', 42]));
  });
});

describe('patient routes', () => {
  let dir: string;
  let ns: FakeNightscout;
  let engine: Engine;
  let app: FastifyInstance;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'phantom-'));
    const store = new JsonStore(dir);
    await store.init();
    ns = new FakeNightscout();
    ns.clock = Date.now();
    const client = new NightscoutClient(new URL('https://ns.example.com'), ns.token, ns.fetch);
    const link = new NightscoutLink(client, store);
    engine = new Engine(store, link, new PatientSimulation('UTC'), 'UTC');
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

  it('starts a disturbance by name, lists it and cancels it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/disturbance/weak-site?hours=6',
    });
    expect(res.statusCode).toBe(201);
    const ev = res.json<PhantomEvent>();
    expect(ev.kind).toBe('weak_site');
    expect(ev.modelId).toBeDefined();
    const list = (await app.inject({ url: '/api/disturbances' })).json<{
      active: { id: string; kind: string; source: string }[];
    }>();
    expect(list.active).toContainEqual(
      expect.objectContaining({ id: ev.modelId, kind: 'weak_site', source: 'hand' }),
    );
    const cancel = await app.inject({
      method: 'POST',
      url: `/api/disturbances/cancel?id=${ev.modelId ?? ''}`,
    });
    expect(cancel.statusCode).toBe(200);
    const again = await app.inject({
      method: 'POST',
      url: `/api/disturbances/cancel?id=${ev.modelId ?? ''}`,
    });
    expect(again.statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'POST', url: '/api/disturbance/teleport' })).statusCode,
    ).toBe(400);
  });

  it('gives each sensor fault its own amount, in its own unit', async () => {
    const act = (params: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: '/api/actions/sensor_fault', payload: { params } });
    const drift = await act({ fault: 'drift' });
    expect(drift.statusCode).toBe(201);
    expect(drift.json<PhantomEvent>().params).toEqual({ fault: 'drift', minutes: 60, drift: 20 });
    const jump = await act({ fault: 'jump', jump: -25 });
    expect(jump.json<PhantomEvent>().params).toEqual({ fault: 'jump', minutes: 60, jump: -25 });
    const stuck = await act({ fault: 'stuck', minutes: 30 });
    expect(stuck.json<PhantomEvent>().params).toEqual({ fault: 'stuck', minutes: 30 });
    const list = (await app.inject({ url: '/api/disturbances' })).json<{
      active: { kind: string; magnitude?: number }[];
    }>();
    // The model takes a drift as a fraction: 20 % is 0.2, not 20.
    expect(list.active).toContainEqual(expect.objectContaining({ kind: 'drift', magnitude: 0.2 }));
    expect(list.active).toContainEqual(expect.objectContaining({ kind: 'jump', magnitude: -25 }));

    expect((await act({ fault: 'drift', jump: 10 })).statusCode).toBe(400);
    expect((await act({ fault: 'drift', drift: 80 })).statusCode).toBe(400);
  });

  it('shows the patient truth in the state', async () => {
    const s = (await app.inject({ url: '/api/state' })).json<{
      modelReady: boolean;
      patient: { plasma: number; insulin: { source: string } };
    }>();
    expect(s.modelReady).toBe(true);
    expect(s.patient.plasma).toBeGreaterThan(3);
    expect(s.patient.insulin.source).toBe('loop');
  });

  it('refuses a hand basal while the loop gives the insulin', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/insulin/basal?rate=1' });
    expect(res.statusCode).toBe(409);
    await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { model: { insulinSource: 'manual' } },
    });
    const ok = await app.inject({ method: 'POST', url: '/api/insulin/basal?rate=1' });
    expect(ok.statusCode).toBe(200);
    expect(engine.settings.model.manualBasal).toBe(1);
  });

  it('fits a patient from clinical numbers and changes the variability', async () => {
    const fit = await app.inject({
      method: 'POST',
      url: '/api/patient/fit',
      payload: { weightKg: 70, basalUh: 0.8, isf: 50, cr: 10 },
    });
    expect(fit.statusCode).toBe(200);
    expect(fit.json<{ parameters: { weight: number } }>().parameters.weight).toBe(70);
    const v = await app.inject({ method: 'POST', url: '/api/variability?level=high' });
    expect(v.json<{ level: string }>().level).toBe('high');
    const det = await app.inject({ method: 'POST', url: '/api/mode/deterministic?on=true' });
    expect(det.json<{ deterministic: boolean }>().deterministic).toBe(true);
    const bad = await app.inject({ method: 'POST', url: '/api/variability/drift?strength=9' });
    expect(bad.statusCode).toBe(400);
  });

  it('fits with dose effects, saves the setting, and starts digestion by name', async () => {
    const fit = await app.inject({
      method: 'POST',
      url: '/api/patient/fit',
      payload: {
        weightKg: 110,
        basalUh: 3,
        isf: 12,
        cr: 4,
        insulin: 'ultra-rapid-lispro',
        doseEffects: true,
      },
    });
    expect(fit.statusCode).toBe(200);
    const fitted = fit.json<{ parameters: { fastFraction: number }; flags: string[] }>();
    expect(fitted.parameters.fastFraction).toBe(0.2);
    expect(fitted.flags).toEqual([]);
    const set = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { model: { doseEffects: true } },
    });
    expect(set.statusCode).toBe(200);
    expect(set.json<{ model: { doseEffects: boolean } }>().model.doseEffects).toBe(true);
    const bad = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { model: { doseEffects: 'yes' } },
    });
    expect(bad.statusCode).toBe(400);
    const slow = await app.inject({ method: 'POST', url: '/api/digestion?factor=0.2&minutes=120' });
    expect(slow.statusCode).toBe(201);
  }, 120_000);
});
