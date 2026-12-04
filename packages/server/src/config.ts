import path from 'node:path';

/** Everything Phantom reads from its environment. One container, configured by env vars. */
export interface Config {
  /** HTTP port for the UI and REST API. `PORT`, default 8080. */
  port: number;
  /** Interface to listen on. `HOST`, default 0.0.0.0 (all, as a container should). */
  host: string;
  /** Nightscout base URL, e.g. https://ns.example.com. `NIGHTSCOUT_URL`. Unset = run without Nightscout. */
  nightscoutUrl: URL | undefined;
  /**
   * A Nightscout access token (Admin Tools: add a subject, copy its token). `NIGHTSCOUT_TOKEN`.
   * Required with NIGHTSCOUT_URL: Nightscout's API v3 does not accept API_SECRET.
   */
  nightscoutToken: string | undefined;
  /** Where state is kept. `DATA_DIR`, default /config. */
  dataDir: string;
  /** Where the built web UI lives. `WEB_DIR`, default the web package's dist next to this server. */
  webDir: string;
  /** Time zone name for the patient's day, e.g. Europe/London. `TZ`, default UTC. */
  timeZone: string;
  /**
   * Protects the UI and the API. `PHANTOM_PASSWORD`. Unset: open to whoever reaches the port, and
   * commands that make AndroidAPS deliver insulin stay off.
   */
  password: string | undefined;
}

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

function nonEmpty(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t === undefined || t === '' ? undefined : t;
}

export function loadConfig(env: Env, defaultWebDir: string): Config {
  const portText = nonEmpty(env['PORT']) ?? '8080';
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`PORT must be a whole number from 1 to 65535, got "${portText}"`);
  }

  let nightscoutUrl: URL | undefined;
  const nsText = nonEmpty(env['NIGHTSCOUT_URL']);
  if (nsText !== undefined) {
    try {
      nightscoutUrl = new URL(nsText);
    } catch {
      throw new ConfigError(`NIGHTSCOUT_URL is not a valid URL: "${nsText}"`);
    }
    if (nightscoutUrl.protocol !== 'https:' && nightscoutUrl.protocol !== 'http:') {
      throw new ConfigError('NIGHTSCOUT_URL must start with https:// or http://');
    }
  }

  const nightscoutToken = nonEmpty(env['NIGHTSCOUT_TOKEN']);
  if (nightscoutUrl !== undefined && nightscoutToken === undefined) {
    throw new ConfigError(
      'NIGHTSCOUT_URL is set but NIGHTSCOUT_TOKEN is not. Make an access token in Nightscout Admin Tools.',
    );
  }
  if (nonEmpty(env['NIGHTSCOUT_API_SECRET']) !== undefined) {
    throw new ConfigError(
      'NIGHTSCOUT_API_SECRET is not used: Nightscout API v3 needs an access token. Set NIGHTSCOUT_TOKEN instead.',
    );
  }

  const timeZone = nonEmpty(env['TZ']) ?? 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    throw new ConfigError(`TZ is not a time zone this runtime knows: "${timeZone}"`);
  }

  return {
    port,
    host: nonEmpty(env['HOST']) ?? '0.0.0.0',
    nightscoutUrl,
    nightscoutToken,
    dataDir: path.resolve(nonEmpty(env['DATA_DIR']) ?? '/config'),
    webDir: path.resolve(nonEmpty(env['WEB_DIR']) ?? defaultWebDir),
    timeZone,
    password: nonEmpty(env['PHANTOM_PASSWORD']),
  };
}

/** The config as it is safe to show: secrets reduced to "set" or "unset". */
export function describeConfig(c: Config): Record<string, unknown> {
  return {
    port: c.port,
    host: c.host,
    nightscoutUrl: c.nightscoutUrl?.origin ?? null,
    nightscoutToken: c.nightscoutToken === undefined ? 'unset' : 'set',
    dataDir: c.dataDir,
    timeZone: c.timeZone,
    password: c.password === undefined ? 'unset' : 'set',
  };
}
