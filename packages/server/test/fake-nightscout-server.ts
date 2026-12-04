/**
 * Runs the test fake of Nightscout's API v3 as a real HTTP server, for trying
 * Phantom end to end without a Nightscout site:
 *
 *   npx tsx packages/server/test/fake-nightscout-server.ts [port]
 *
 * then start Phantom with NIGHTSCOUT_URL=http://localhost:1337 and
 * NIGHTSCOUT_TOKEN=phantom-0123456789abcdef. It seeds a few loop records
 * (SMBs, a temp basal, device statuses, a profile) so the chart has something to show.
 * Data lives in memory and is gone when it stops.
 */
import { createServer } from 'node:http';
import { FakeNightscout } from './fake-nightscout.js';

const port = Number(process.argv[2] ?? 1337);
const ns = new FakeNightscout();
ns.clock = Date.now();

const now = Date.now();
for (let i = 1; i <= 6; i++) {
  const t = now - i * 40 * 60_000;
  ns.insert('treatments', {
    eventType: 'SMB',
    insulin: 0.2 * i,
    isSMB: true,
    date: t,
    app: 'AAPS',
  });
  ns.insert('devicestatus', {
    date: t,
    device: 'openaps://fake',
    openaps: { iob: { iob: 0.3 * i }, suggested: { COB: 10 * i, eventualBG: 110 + 5 * i } },
  });
}
ns.insert('treatments', {
  eventType: 'Temp Basal',
  rate: 0.5,
  duration: 30,
  date: now - 20 * 60_000,
  app: 'AAPS',
});
ns.insert('profile', { date: now - 86_400_000, defaultProfile: 'Bench', store: {} });

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    ns.clock = Math.max(ns.clock, Date.now());
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
    const body = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : undefined;
    const init: RequestInit = { method: req.method ?? 'GET', headers };
    if (body !== undefined) init.body = body;
    void ns.fetch(new URL(req.url ?? '/', `http://localhost:${port}`), init).then(async (r) => {
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(await r.text());
      console.log(`${req.method} ${req.url?.replace(ns.token, '<token>')} -> ${r.status}`);
    });
  });
}).listen(port, () => {
  console.log(`fake Nightscout on http://localhost:${port}, token ${ns.token}`);
});
