import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { ConfigError, loadConfig, type Config } from './config.js';
import { JsonStore } from './storage.js';

const defaultWebDir = fileURLToPath(new URL('../../web/dist', import.meta.url));

function configOrExit(): Config {
  try {
    return loadConfig(process.env, defaultWebDir);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`Phantom: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }
}

const config = configOrExit();
const store = new JsonStore(config.dataDir);
await store.init();

const app = await buildApp(config);

const shutdown = (signal: string): void => {
  app.log.info(`${signal}: shutting down`);
  void app.close().then(() => process.exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

await app.listen({ port: config.port, host: config.host });
