import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { ConfigError, describeConfig, loadConfig } from '../src/config.js';
import { NightscoutClient, NightscoutError } from '../src/nightscout.js';
import { Scheduler } from '../src/scheduler.js';
import { JsonStore } from '../src/storage.js';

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
    expect(() => loadConfig({ NIGHTSCOUT_URL: 'not a url' }, '/web')).toThrow(ConfigError);
    expect(() => loadConfig({ NIGHTSCOUT_URL: 'ftp://x' }, '/web')).toThrow(ConfigError);
    expect(() => loadConfig({ TZ: 'Mars/Olympus' }, '/web')).toThrow(ConfigError);
  });

  it('never shows secrets', () => {
    const c = loadConfig(
      { NIGHTSCOUT_TOKEN: 'secret-token', NIGHTSCOUT_API_SECRET: 'hunter2hunter2' },
      '/web',
    );
    const shown = JSON.stringify(describeConfig(c));
    expect(shown).not.toContain('secret-token');
    expect(shown).not.toContain('hunter2');
  });
});

describe('NightscoutClient', () => {
  it('sends the token as a query parameter', async () => {
    const fetchMock = vi.fn(async () => new Response('{"status":"ok"}', { status: 200 }));
    const ns = new NightscoutClient(
      new URL('https://ns.example.com/'),
      { token: 'tok' },
      fetchMock,
    );
    await ns.status();
    const [url] = fetchMock.mock.calls[0] as unknown as [URL];
    expect(url.href).toBe('https://ns.example.com/api/v1/status.json?token=tok');
  });

  it('keeps a sub-path in the base URL', () => {
    const ns = new NightscoutClient(new URL('https://host/ns'), {}, vi.fn());
    expect(ns.url('/api/v1/entries.json').href).toBe('https://host/ns/api/v1/entries.json');
  });

  it('sends the API secret as its SHA-1', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 200 }));
    const ns = new NightscoutClient(
      new URL('https://ns.example.com'),
      { apiSecret: 'abc' },
      fetchMock,
    );
    await ns.uploadEntries([]);
    const [, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers['api-secret']).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(init.method).toBe('POST');
  });

  it('turns an HTTP error into a NightscoutError', async () => {
    const ns = new NightscoutClient(
      new URL('https://ns.example.com'),
      {},
      vi.fn(async () => new Response('nope', { status: 401 })),
    );
    await expect(ns.status()).rejects.toBeInstanceOf(NightscoutError);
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

  it('refuses names that could escape the directory', async () => {
    await expect(new JsonStore(dir).write('../x', {})).rejects.toThrow();
  });
});

describe('REST API', () => {
  it('answers health and info', async () => {
    const app = await buildApp(loadConfig({ NIGHTSCOUT_TOKEN: 't' }, '/nonexistent'), {
      logger: false,
    });
    expect((await app.inject({ url: '/api/health' })).json()).toEqual({ ok: true });
    const info = (await app.inject({ url: '/api/info' })).json<{ name: string }>();
    expect(info.name).toBe('Phantom');
    await app.close();
  });
});
