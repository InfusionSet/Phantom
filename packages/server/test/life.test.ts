import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { dayNumber, planDay, type LifeStep } from '@phantom/model';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { Engine, type ApplyResult, type PhantomEvent, type Simulation } from '../src/engine.js';
import type { PlannedStep } from '../src/life.js';
import { NightscoutClient } from '../src/nightscout.js';
import { NightscoutLink } from '../src/nightscout-link.js';
import { PatientSimulation } from '../src/patient.js';
import {
  applySettingsPatch,
  clockMinute,
  DEFAULT_SETTINGS,
  lifeOptions,
  withDefaults,
  type Settings,
} from '../src/settings.js';
import { JsonStore } from '../src/storage.js';
import { localMidnight, localTime } from '../src/time.js';
import { lifeEvent } from '../src/treatments.js';
import { FakeNightscout } from './fake-nightscout.js';

const MIN = 60_000;
const TZ = 'Europe/London';
/** Monday 7 December 2026, 00:00 in London (GMT, so also UTC). */
const MONDAY = Date.UTC(2026, 11, 7);

/** A patient that remembers what it was told and reads a flat 110. */
class RecordingSimulation implements Simulation {
  readonly ready = true;
  applied: { event: PhantomEvent; at: number }[] = [];
  reset(): void {
    // nothing to reset
  }
  apply(event: PhantomEvent, at: number): ApplyResult {
    this.applied.push({ event, at });
    return { applied: true, modelId: `m${this.applied.length}` };
  }
  step(): { sgv: number } {
    return { sgv: 110 };
  }
}

interface View {
  today: { steps: { at: number; status: string; reason?: string }[] };
}

function planned(step: LifeStep, at = MONDAY + step.minute * MIN): PlannedStep {
  return { id: `x.0.${step.id}`, at, status: 'planned', revision: 0, step };
}

describe('daily-life settings', () => {
  it('are off by default, with the model’s defaults as clock times', () => {
    const s = withDefaults(undefined);
    expect(s.life.enabled).toBe(false);
    expect(s.life.notes).toBe(true);
    expect(s.life.wake).toBe('07:00');
    expect(s.life.lunch).toEqual({ time: '12:30', grams: 60 });
  });

  it('take a partial change, normalise times, and refuse bad values', () => {
    const next = applySettingsPatch(DEFAULT_SETTINGS, {
      life: { enabled: true, wake: '6:45', lunch: { grams: 80 }, exercisePerWeek: 5 },
    });
    expect(next.life).toMatchObject({
      enabled: true,
      wake: '06:45',
      lunch: { time: '12:30', grams: 80 },
      exercisePerWeek: 5,
    });
    const bad: unknown[] = [
      { life: { wake: '25:00' } },
      { life: { missedRate: 2 } },
      { life: { missedRate: 0.6, lateRate: 0.6 } },
      { life: { lunch: { grams: 500 } } },
      { life: { lunch: { size: 5 } } },
      { life: { teleport: true } },
      { life: { enabled: 'yes' } },
    ];
    for (const patch of bad) expect(() => applySettingsPatch(DEFAULT_SETTINGS, patch)).toThrow();
  });

  it('fill in what an older settings file lacks and drop what no longer validates', () => {
    const s = withDefaults({
      simulation: { running: true, seed: 3 },
      life: { enabled: true, wake: 'soon', bed: '23:30' },
    } as unknown as Partial<Settings>);
    expect(s.life.enabled).toBe(true);
    expect(s.life.wake).toBe('07:00');
    expect(s.life.bed).toBe('23:30');
    expect(s.life.dinner.grams).toBe(75);
  });

  it('turn into the model’s options, with a bedtime after midnight past 1440', () => {
    const o = lifeOptions({
      ...DEFAULT_SETTINGS.life,
      bed: '00:30',
      breakfast: { time: '08:15', grams: 30 },
    });
    expect(o.bed).toBe(24 * 60 + 30);
    expect(o.breakfast).toEqual({ time: 8 * 60 + 15, grams: 30 });
    expect(clockMinute('7:05')).toBe(425);
    expect(clockMinute('7.05')).toBeUndefined();
  });
});

describe('local time helpers', () => {
  it('find local midnight and clock times across a change to summer time', () => {
    // 29 March 2026: London goes from 01:00 GMT to 02:00 BST.
    const noon = Date.UTC(2026, 2, 29, 11); // 12:00 BST
    const midnight = localMidnight(TZ, noon);
    expect(midnight).toBe(Date.UTC(2026, 2, 29, 0));
    expect(localTime(TZ, midnight, 18 * 60 + 30)).toBe(Date.UTC(2026, 2, 29, 17, 30));
  });
});

describe('daily-life treatments for Nightscout', () => {
  const eat = (over: Partial<Extract<LifeStep, { kind: 'eat' }>>): LifeStep => ({
    id: '1',
    kind: 'eat',
    meal: 'lunch',
    label: 'Lunch',
    minute: 750,
    grams: 62,
    type: 'mixed',
    entry: 'on-time',
    entered: 50,
    delay: 0,
    ...over,
  });

  it('enters an announced meal as carbs, with the carbs the person counted', () => {
    const e = lifeEvent(planned(eat({})), true);
    expect(e).toMatchObject({ kind: 'meal', announced: true, body: { grams: 62, type: 'mixed' } });
    const doc = e.nightscout?.(MONDAY, 'n', TZ);
    expect(doc).toMatchObject({
      eventType: 'Carb Correction',
      carbs: 50,
      app: 'phantom',
      enteredBy: 'Phantom',
      date: MONDAY,
      created_at: new Date(MONDAY).toISOString(),
      utcOffset: 0,
      notes: 'n',
    });
    expect(doc).not.toHaveProperty('insulin');
  });

  it('logs a meal nobody entered as a Note without a carbs field, or not at all', () => {
    const never = eat({ entry: 'never', entered: undefined });
    const e = lifeEvent(planned(never), true);
    expect(e).toMatchObject({ kind: 'carbs', announced: false, body: { grams: 62 } });
    const doc = e.nightscout?.(MONDAY, 'n', TZ);
    expect(doc?.['eventType']).toBe('Note');
    expect(doc).not.toHaveProperty('carbs');
    expect(e.note).toContain('62 g');
    expect(lifeEvent(planned(never), false).nightscout).toBeUndefined();
  });

  it('enters a late meal’s carbs at the entry, not at the meal', () => {
    const late = lifeEvent(planned(eat({ entry: 'late', delay: 25 })), true);
    expect(late.announced).toBe(false);
    expect(late.nightscout?.(MONDAY, 'n', TZ)).not.toHaveProperty('carbs');
    const entry = lifeEvent(
      planned({
        id: '2',
        kind: 'entry',
        meal: '1',
        label: 'Lunch entered',
        minute: 775,
        grams: 50,
        delay: 25,
      }),
      false,
    );
    expect(entry).toMatchObject({ kind: 'carb_entry', announced: true });
    expect(entry.body).toBeUndefined();
    expect(entry.nightscout?.(MONDAY, 'n', TZ)).toMatchObject({
      eventType: 'Carb Correction',
      carbs: 50,
    });
  });

  it('logs exercise as an Exercise treatment with its length, notes or not', () => {
    const step: LifeStep = {
      id: '3',
      kind: 'exercise',
      activity: 'run',
      label: 'Run',
      minute: 1080,
      minutes: 40,
      intensity: 'hard',
      severity: 1.1,
    };
    for (const notes of [true, false]) {
      const e = lifeEvent(planned(step), notes);
      expect(e.body).toEqual({ minutes: 40, intensity: 'hard', severity: 1.1 });
      const doc = e.nightscout?.(MONDAY, 'n', TZ);
      expect(doc).toMatchObject({ eventType: 'Exercise', duration: 40 });
      expect(doc).not.toHaveProperty('carbs');
    }
  });

  it('writes waking, bed, stress and illness as Notes, and only with notes on', () => {
    const steps: LifeStep[] = [
      { id: '4', kind: 'wake', label: 'Woke up', minute: 420 },
      { id: '5', kind: 'sleep', label: 'Went to bed', minute: 1380 },
      {
        id: '6',
        kind: 'stress',
        label: 'Stressful stretch',
        minute: 600,
        minutes: 90,
        severity: 1,
      },
      {
        id: '7',
        kind: 'illness',
        label: 'Coming down with something',
        minute: 420,
        hours: 30,
        severity: 1,
      },
    ];
    for (const s of steps) {
      expect(lifeEvent(planned(s), true).nightscout?.(MONDAY, 'n', TZ)['eventType']).toBe('Note');
      expect(lifeEvent(planned(s), false).nightscout).toBeUndefined();
    }
    expect(lifeEvent(planned(steps[2] as LifeStep), true).body).toEqual({
      minutes: 90,
      severity: 1,
    });
    expect(lifeEvent(planned(steps[3] as LifeStep), true).body).toEqual({ hours: 30, severity: 1 });
  });
});

describe('the daily-life mode in the engine', () => {
  let dir: string;
  let ns: FakeNightscout;
  let store: JsonStore;
  let sim: RecordingSimulation;
  let engine: Engine;
  let app: FastifyInstance;
  let clock: number;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'phantom-life-'));
    store = new JsonStore(dir);
    await store.init();
    ns = new FakeNightscout();
    clock = MONDAY;
    const client = new NightscoutClient(new URL('https://ns.example.com'), ns.token, ns.fetch);
    const link = new NightscoutLink(client, store, () => clock);
    sim = new RecordingSimulation();
    engine = new Engine(store, link, sim, TZ, () => clock);
    await engine.load();
    const config = loadConfig(
      { NIGHTSCOUT_URL: 'https://ns.example.com', NIGHTSCOUT_TOKEN: ns.token, DATA_DIR: dir },
      '/nonexistent',
    );
    app = await buildApp(config, engine, { logger: false });
    await engine.updateSettings({ simulation: { running: true, seed: 5 } });
  });
  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** Ticks every 5 minutes until `until`. */
  async function runUntil(until: number): Promise<void> {
    while (clock + 5 * MIN <= until) {
      clock += 5 * MIN;
      await engine.tick(clock);
    }
  }

  it('does nothing by itself while off', async () => {
    await runUntil(MONDAY + 24 * 60 * MIN);
    expect(engine.getEvents(0).filter((e) => e.source === 'life')).toHaveLength(0);
    expect(ns.docs('treatments')).toHaveLength(0);
  });

  it('lives a whole day from the plan, and tells Nightscout what a person would', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      // late and missed entries made common, and a bedtime after midnight, to see them all
      payload: { life: { enabled: true, lateRate: 0.5, missedRate: 0.2, bed: '00:30' } },
    });
    expect(res.statusCode).toBe(200);
    expect(await store.read('settings')).toMatchObject({ life: { enabled: true } });

    await runUntil(MONDAY + 26 * 60 * MIN);
    const plan = planDay(5, dayNumber(2026, 12, 7), lifeOptions(engine.settings.life));
    const events = engine.getEvents(0).filter((e) => e.source === 'life');
    expect(events.map((e) => e.label)).toEqual(plan.steps.map((s) => s.label));
    // each at its planned time, and the body got it then
    plan.steps.forEach((s, i) => expect(events[i]?.at).toBe(MONDAY + s.minute * MIN));
    for (const a of sim.applied) expect(a.at).toBe(a.event.at);
    expect(events.some((e) => e.kind === 'carb_entry')).toBe(true);
    // Monday's bedtime is after midnight, carried out from Monday's plan
    expect(events.at(-1)?.label).toBe('Went to bed');
    expect(events.at(-1)?.at).toBeGreaterThan(MONDAY + 24 * 60 * MIN);

    const treatments = ns.docs('treatments');
    // Only what the loop is told carries carbs, and only those events are "announced".
    const withCarbs = treatments.filter((t) => t['carbs'] !== undefined);
    const announced = events.filter((e) => e.announced);
    expect(withCarbs.map((t) => t['carbs'])).toEqual(
      announced.map((e) => (e.kind === 'meal' ? e.params['entered'] : e.params['grams'])),
    );
    for (const t of withCarbs) expect(t['eventType']).toBe('Carb Correction');
    for (const t of treatments) expect(t['app']).toBe('phantom');
    expect(
      treatments.every((t) =>
        ['Carb Correction', 'Note', 'Exercise'].includes(String(t['eventType'])),
      ),
    ).toBe(true);
    // every event that was written records how
    for (const e of events.filter((x) => x.nightscoutId !== undefined)) {
      expect(treatments.find((t) => t.identifier === e.nightscoutId)?.['eventType']).toBe(
        e.nightscoutType,
      );
    }
    // the body ate every meal, told or not
    const eaten = plan.steps.filter((s) => s.kind === 'eat');
    const bodyMeals = sim.applied.filter(
      (a) => a.event.kind === 'meal' || a.event.kind === 'carbs',
    );
    expect(bodyMeals.map((a) => a.event.params['grams'])).toEqual(
      eaten.map((s) => s.kind === 'eat' && s.grams),
    );

    const view = (await app.inject({ url: '/api/life' })).json<{
      enabled: boolean;
      today: { date: string; steps: { status: string }[] };
      earlier: { date: string; steps: { status: string }[] }[];
    }>();
    expect(view.enabled).toBe(true);
    // now past midnight: the new day is planned, Monday is done
    expect(view.today.date).toBe('2026-12-08');
    const monday = view.earlier.find((d) => d.date === '2026-12-07');
    if (monday !== undefined) expect(monday.steps.every((s) => s.status === 'done')).toBe(true);
  });

  it('skips what was already past when switched on, and cancels the rest when switched off', async () => {
    await runUntil(MONDAY + 13 * 60 * MIN);
    await engine.updateSettings({ life: { enabled: true } });
    let view = engine.life.view(engine.settings, clock) as View;
    for (const s of view.today.steps) {
      expect(s.status).toBe(s.at < clock ? 'skipped' : 'planned');
    }
    await runUntil(MONDAY + 15 * 60 * MIN);
    const before = engine.getEvents(0).filter((e) => e.source === 'life').length;
    await engine.updateSettings({ life: { enabled: false } });
    view = engine.life.view(engine.settings, clock) as View;
    expect(view.today.steps.some((s) => s.status === 'cancelled')).toBe(true);
    expect(view.today.steps.some((s) => s.status === 'planned')).toBe(false);
    await runUntil(MONDAY + 24 * 60 * MIN);
    expect(engine.getEvents(0).filter((e) => e.source === 'life')).toHaveLength(before);
  });

  it('plans the rest of today again when its settings change, keeping what happened', async () => {
    await engine.updateSettings({ life: { enabled: true } });
    await runUntil(MONDAY + 12 * 60 * MIN);
    const done = engine.getEvents(0).filter((e) => e.source === 'life').length;
    expect(done).toBeGreaterThan(0);
    await engine.updateSettings({ life: { dinner: { time: '20:00', grams: 100 } } });
    const view = engine.life.view(engine.settings, clock) as {
      today: {
        steps: { status: string; kind: string; meal?: string; grams?: number; at: number }[];
      };
    };
    expect(view.today.steps.filter((s) => s.status === 'done')).toHaveLength(done);
    const dinner = view.today.steps.find((s) => s.kind === 'eat' && s.meal === 'dinner');
    expect(dinner?.status).toBe('planned');
    expect(dinner?.grams).toBeGreaterThanOrEqual(75);
  });

  it('skips steps it was paused through, rather than piling them up', async () => {
    await engine.updateSettings({ life: { enabled: true } });
    await engine.updateSettings({ simulation: { running: false } });
    await runUntil(MONDAY + 14 * 60 * MIN);
    await engine.updateSettings({ simulation: { running: true } });
    clock += 5 * MIN;
    await engine.tick(clock);
    expect(engine.getEvents(0).filter((e) => e.source === 'life')).toHaveLength(0);
    const view = engine.life.view(engine.settings, clock) as {
      today: { steps: { status: string; at: number }[] };
    };
    for (const s of view.today.steps.filter((x) => x.at < clock - 30 * MIN))
      expect(s.status).toBe('skipped');
  });
});

describe('a day of daily life on the real patient', () => {
  it('moves glucose with the meals, and the same seed gives the same day', async () => {
    const run = async (): Promise<number[]> => {
      const dir = await mkdtemp(path.join(tmpdir(), 'phantom-life-real-'));
      try {
        const store = new JsonStore(dir);
        await store.init();
        let clock = MONDAY;
        const link = new NightscoutLink(undefined, store, () => clock);
        const engine = new Engine(store, link, new PatientSimulation(TZ), TZ, () => clock);
        await engine.load();
        await engine.updateSettings({
          simulation: { running: true, seed: 11 },
          model: { insulinSource: 'manual', deterministic: true },
          life: { enabled: true },
        });
        for (let i = 0; i < 288; i++) {
          clock += 5 * MIN;
          await engine.tick(clock);
        }
        return engine.getReadings().map((r) => r.sgv);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    };
    const a = await run();
    expect(a.length).toBeGreaterThan(280);
    // a manual basal and no boluses: the meals push glucose well up
    expect(Math.max(...a) - Math.min(...a)).toBeGreaterThan(60);
    expect(await run()).toEqual(a);
  });
});
