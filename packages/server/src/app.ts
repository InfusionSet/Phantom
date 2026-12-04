import { existsSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { MODEL_VERSION } from '@phantom/model';
import { describeConfig, type Config } from './config.js';

export const SERVER_VERSION = '0.0.0';

export async function buildApp(
  config: Config,
  opts: { logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? true });

  app.get('/api/health', () => ({ ok: true }));

  app.get('/api/info', () => ({
    name: 'Phantom',
    version: SERVER_VERSION,
    modelVersion: MODEL_VERSION,
    config: describeConfig(config),
  }));

  if (existsSync(config.webDir)) {
    await app.register(fastifyStatic, { root: config.webDir });
  } else {
    app.log.warn(`web UI not found at ${config.webDir}; serving the API only`);
  }

  return app;
}
