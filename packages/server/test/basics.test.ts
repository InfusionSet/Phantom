import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigError, describeConfig, loadConfig } from '../src/config.js';
import { Scheduler } from '../src/scheduler.js';
import { JsonStore } from '../src/storage.js';
import {
  applySettingsPatch,
  DEFAULT_SETTINGS,
  SettingsError,
  withDefaults,
} from '../src/settings.js';
import { ACTIONS, ActionError, findAction, validateParams } from '../src/actions.js';

describe('loadConfig', () => {
  it('uses defaults when nothing is set', () => {
    const c = loadConfig({}, '/web');
    expect(c.port).toBe(8080);
    expect(c.host).toBe('0.0.0.0');
    expect(c.nightscoutUrl).toBeUndefined();
    expect(c.timeZone).toBe('UTC');
    expect(c.dataDir).toBe(path.resolve('/config'));
  });

  it('reads every variable', () => {
    const c = loadConfig(
      {
        PORT: '9000',
        NIGHTSCOUT_URL: 'https://ns.example.com',
        NIGHTSCOUT_TOKEN: 'phantom-abc',
        DATA_DIR: '/data',
        TZ: 'Europe/London',
      },
      '/web',
    );
    expect(c.port).toBe(9000);
    expect(c.nightscoutUrl?.origin).toBe('https://ns.example.com');
    expect(c.nightscoutToken).toBe('phantom-abc');
    expect(c.timeZone).toBe('Europe/London');
  });

  it('rejects bad values with a plain message', () => {
    expect(() => loadConfig({ PORT: 'eighty' }, '/web')).toThrow(ConfigError);
    expect(() =>
      loadConfig({ NIGHTSCOUT_URL: 'not a url', NIGHTSCOUT_TOKEN: 't' }, '/web'),
    ).toThrow(ConfigError);
    expect(() => loadConfig({ NIGHTSCOUT_URL: 'ftp://x', NIGHTSCOUT_TOKEN: 't' }, '/web')).toThrow(
      ConfigError,
    );
    expect(() => loadConfig({ TZ: 'Mars/Olympus' }, '/web')).toThrow(ConfigError);
  });

  it('needs a token with a Nightscout URL, and refuses API_SECRET', () => {
    expect(() => loadConfig({ NIGHTSCOUT_URL: 'https://ns.example.com' }, '/web')).toThrow(
      /NIGHTSCOUT_TOKEN/,
    );
    expect(() => loadConfig({ NIGHTSCOUT_API_SECRET: 'hunter2hunter2' }, '/web')).toThrow(
      /access token/,
    );
  });

  it('never shows the token', () => {
    const c = loadConfig(
      { NIGHTSCOUT_URL: 'https://ns.example.com', NIGHTSCOUT_TOKEN: 'secret-token' },
      '/web',
    );
    expect(JSON.stringify(describeConfig(c))).not.toContain('secret-token');
  });
});

describe('Scheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fires on wall-clock multiples of the period', async () => {
    vi.setSystemTime(new Date('2026-12-04T10:02:30Z'));
    const fired: string[] = [];
    const s = new Scheduler(5 * 60_000, async (now) => {
      fired.push(now.toISOString());
    });
    s.start();
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    s.stop();
    expect(fired).toEqual(['2026-12-04T10:05:00.000Z', '2026-12-04T10:10:00.000Z']);
  });
});

describe('JsonStore', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'phantom-'));
  });
  afterEach(async () => rm(dir, { recursive: true, force: true }));

  it('writes and reads back', async () => {
    const s = new JsonStore(dir);
    await s.init();
    expect(await s.read('state')).toBeUndefined();
    await s.write('state', { a: 1 });
    expect(await s.read('state')).toEqual({ a: 1 });
  });

  it('takes many saves of one file at once, keeping the last, with no temp files left', async () => {
    const s = new JsonStore(dir);
    await s.init();
    const value = { n: 0 };
    const saves = [];
    for (let i = 1; i <= 50; i++) {
      value.n = i;
      saves.push(s.write('state', value));
    }
    await Promise.all(saves);
    expect(await s.read('state')).toEqual({ n: 50 });
    expect(await readdir(dir)).toEqual(['state.json']);
  });

  it('refuses names that could escape the directory', async () => {
    await expect(new JsonStore(dir).write('../x', {})).rejects.toThrow();
  });
});

describe('settings', () => {
  it('applies a partial patch and keeps the rest', () => {
    const s = applySettingsPatch(DEFAULT_SETTINGS, { simulation: { seed: 42 } });
    expect(s.simulation).toEqual({ running: false, seed: 42 });
    expect(s.nightscout).toEqual(DEFAULT_SETTINGS.nightscout);
    expect(DEFAULT_SETTINGS.simulation.seed).toBe(1);
  });

  it('refuses unknown keys and wrong types', () => {
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { simulation: { sed: 1 } })).toThrow(
      SettingsError,
    );
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { simulation: { running: 'yes' } })).toThrow(
      SettingsError,
    );
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { other: {} })).toThrow(SettingsError);
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, [])).toThrow(SettingsError);
  });

  it('fills a partial saved file from the defaults', () => {
    expect(withDefaults({ simulation: { running: true, seed: 3 } }).nightscout.deviceName).toBe(
      'Dexcom G6',
    );
  });
});

describe('actions', () => {
  it('have unique kinds and valid defaults', () => {
    const kinds = ACTIONS.map((a) => a.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const a of ACTIONS) expect(() => validateParams(a, {})).not.toThrow();
  });

  it('announce only the announced meal', () => {
    expect(ACTIONS.filter((a) => a.announced).map((a) => a.kind)).toEqual(['meal']);
    expect(findAction('carbs')?.announced).toBe(false);
  });

  it('leave a blank optional size out, for the body to draw', () => {
    const stress = findAction('stress');
    if (stress === undefined) throw new Error('missing');
    expect(validateParams(stress, {})).toEqual({});
    expect(validateParams(stress, { minutes: '90', severity: '' })).toEqual({ minutes: 90 });
  });

  it('check parameter ranges and options', () => {
    const meal = findAction('carbs');
    if (meal === undefined) throw new Error('missing');
    expect(validateParams(meal, { grams: 60 })).toEqual({ grams: 60, type: 'mixed' });
    expect(() => validateParams(meal, { grams: 999 })).toThrow(ActionError);
    expect(() => validateParams(meal, { type: 'instant' })).toThrow(ActionError);
    expect(() => validateParams(meal, { colour: 'red' })).toThrow(ActionError);
  });
});
