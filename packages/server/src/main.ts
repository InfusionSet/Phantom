import { fileURLToPath } from 'node:url';
import { AapsService } from './aaps.js';
import { buildApp } from './app.js';
import { ConfigError, loadConfig, type Config } from './config.js';
import { Engine } from './engine.js';
import { NightscoutClient } from './nightscout.js';
import { NightscoutLink } from './nightscout-link.js';
import { PatientSimulation } from './patient.js';
import { Scheduler } from './scheduler.js';
import { SeedService } from './seed.js';
import { JsonStore } from './storage.js';

/** CGM readings every 5 minutes, like a real sensor. */
const TICK_MS = 5 * 60_000;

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

const client =
  config.nightscoutUrl !== undefined && config.nightscoutToken !== undefined
    ? new NightscoutClient(config.nightscoutUrl, config.nightscoutToken)
    : undefined;
const link = new NightscoutLink(client, store);
const engine = new Engine(store, link, new PatientSimulation(config.timeZone), config.timeZone);
await engine.load();

const aaps = new AapsService(client, config.nightscoutUrl, store, config.password);
await aaps.load();

const seed = new SeedService(client, store, {
  timeZone: config.timeZone,
  password: config.password,
  source: () => ({
    seed: engine.settings.simulation.seed,
    preset: engine.settings.model.preset,
    doseEffects: engine.settings.model.doseEffects,
  }),
});
await seed.load();

const app = await buildApp(config, engine, { aaps, seed });

const scheduler = new Scheduler(
  TICK_MS,
  (now) => engine.tick(now.getTime()),
  (e) => app.log.error(e, 'tick failed'),
);

const shutdown = (signal: string): void => {
  app.log.info(`${signal}: shutting down`);
  scheduler.stop();
  void seed.stop();
  void app.close().then(() => process.exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

await app.listen({ port: config.port, host: config.host });
scheduler.start();
if (client !== undefined) {
  // Check the link and read the loop's state now rather than at the first tick.
  void link.check().then(() => (engine.settings.nightscout.readBack ? link.pull() : undefined));
}
