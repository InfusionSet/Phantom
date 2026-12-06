/**
 * Phone-sized screenshots of Phantom's page, for the user guide (docs/guide/).
 *
 *   cd tools/screenshots
 *   npm install
 *   npx tsx capture.ts --url http://phantom.local:8080
 *
 * It opens the page in Chrome at the size of a phone (390 x 844, three pixels to the point, touch),
 * visits each section and saves one PNG per shot in docs/guide/img/. See README.md.
 *
 * What it promises:
 * - It never types a password. When the page asks for one, the window waits for a person to log
 *   in, then keeps the session (a cookie) in .auth/, which is gitignored, so later runs within 30
 *   days need no login.
 * - It changes nothing. Every request to the API other than GET is blocked, except the login a
 *   person makes in the window, so a stray click cannot feed, dose, seed, reset or pair the
 *   patient. Forms are opened to be photographed and closed without being sent.
 * - It hides private details before each shot: the Nightscout address (read from the page),
 *   the address the page was opened at, any private network address, and any string given in
 *   mask.local.json or with --mask. A shot whose page still contains one of them is not saved.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');

// ---------------------------------------------------------------- options

const { values: opt } = parseArgs({
  options: {
    url: { type: 'string' },
    out: { type: 'string', default: path.join(REPO, 'docs/guide/img') },
    'mask-file': { type: 'string', default: path.join(HERE, 'mask.local.json') },
    mask: { type: 'string', multiple: true, default: [] },
    scheme: { type: 'string', default: 'light' },
    only: { type: 'string' },
    headless: { type: 'boolean', default: false },
    browser: { type: 'string', default: 'chrome' },
    list: { type: 'boolean', default: false },
    'login-wait': { type: 'string', default: '15' },
    timezone: { type: 'string' },
  },
});

// ---------------------------------------------------------------- the shots

/** Where a shot is taken: which section, what to scroll to, and what to open first. */
interface Shot {
  name: string;
  /** The section, picked with the bar at the bottom. */
  tab: 'watch' | 'act' | 'tune' | 'connect';
  /** Brought to the top of the screen. Without it the section is shown from its top. */
  at?: Target;
  /**
   * Clicked to open a dialog, which is photographed and then closed without being sent. Only
   * things that open a dialog belong here, never a button that does something by itself.
   */
  open?: Target;
  /** With `open`: the dialog is scrolled to its end, for a form taller than the screen. */
  end?: boolean;
  /** Skipped, not failed, when its element is not on the page (it shows only in some states). */
  optional?: boolean;
  /** Seconds to let the page settle after opening; a chart redraw or a dialog animation. */
  settle?: number;
}

/** An element: a CSS selector, optionally the one whose text contains `text`. */
interface Target {
  css: string;
  text?: string;
}

const card = (heading: string, root = ''): Target => ({ css: `${root} .card`, text: heading });

export const SHOTS: Shot[] = [
  // Watch
  { name: 'watch', tab: 'watch' },
  { name: 'watch-seed-offer', tab: 'watch', at: { css: '#seed-notice .notice' }, optional: true },
  { name: 'watch-chart', tab: 'watch', at: { css: '.card.hero' } },
  { name: 'watch-compare', tab: 'watch', at: { css: 'section[aria-labelledby="h-compare"]' } },
  { name: 'watch-body', tab: 'watch', at: { css: 'section[aria-labelledby="h-body"]' } },
  // Act
  { name: 'act', tab: 'act' },
  { name: 'act-life', tab: 'act', at: { css: '#act-life .card' } },
  { name: 'act-aaps', tab: 'act', at: { css: '#act-aaps' } },
  { name: 'act-eat', tab: 'act', open: { css: '#act-body .tile.eat' } },
  { name: 'act-eat-end', tab: 'act', open: { css: '#act-body .tile.eat' }, end: true },
  { name: 'act-stress', tab: 'act', open: { css: '#act-body .tile', text: 'Stress' } },
  { name: 'act-exercise', tab: 'act', open: { css: '#act-body .tile', text: 'Exercise' } },
  { name: 'act-site-failure', tab: 'act', open: { css: '#act-body .tile', text: 'Site failure' } },
  { name: 'act-sensor-fault', tab: 'act', open: { css: '#act-body .tile', text: 'Sensor fault' } },
  { name: 'act-temp-target', tab: 'act', open: { css: '#act-aaps .tile', text: 'Temp target' } },
  {
    name: 'act-profile-switch',
    tab: 'act',
    open: { css: '#act-aaps .tile', text: 'Profile switch' },
    optional: true,
  },
  { name: 'act-loop-mode', tab: 'act', open: { css: '#act-aaps .tile', text: 'Loop mode' } },
  // Tune
  { name: 'tune', tab: 'tune' },
  { name: 'tune-variation', tab: 'tune', at: card('How much the body varies', '#tune') },
  { name: 'tune-pattern', tab: 'tune', at: { css: '#tune .field', text: 'Time of day' } },
  { name: 'tune-insulin', tab: 'tune', at: card('Insulin and sensor', '#tune') },
  {
    name: 'tune-start-over',
    tab: 'tune',
    open: { css: '#tune button', text: 'Start the patient over' },
  },
  // Connect
  { name: 'connect', tab: 'connect' },
  { name: 'connect-history', tab: 'connect', at: { css: '#seed-block' }, optional: true },
  {
    name: 'connect-history-ask',
    tab: 'connect',
    open: { css: '#seed-block button:enabled', text: 'Fill in' },
    optional: true,
  },
  { name: 'connect-aaps', tab: 'connect', at: card('AndroidAPS', '#connect') },
  { name: 'connect-about', tab: 'connect', at: card('This Phantom', '#connect') },
];

// ---------------------------------------------------------------- masking

interface Mask {
  find: string;
  put: string;
}

/** Strings to hide: from mask.local.json ({"real": "shown instead"}) and --mask real[=shown]. */
function loadMasks(): Mask[] {
  const masks: Mask[] = [];
  const file = opt['mask-file'];
  if (file !== undefined && existsSync(file)) {
    const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    for (const [find, put] of Object.entries(json)) {
      if (find.startsWith('//') || find === '') continue;
      masks.push({ find, put: typeof put === 'string' ? put : '•••' });
    }
  }
  for (const m of opt.mask ?? []) {
    const i = m.indexOf('=');
    masks.push(i < 0 ? { find: m, put: '•••' } : { find: m.slice(0, i), put: m.slice(i + 1) });
  }
  return masks.filter((m) => m.find.length >= 3);
}

/**
 * Runs in the page: rewrites every text, input value and attribute that holds a masked string,
 * now and whenever the page redraws. Private network addresses (the 10, 172.16-31 and 192.168 ranges)
 * are always replaced, with an address kept for documentation (192.0.2.10).
 *
 * Plain JavaScript in a string, not a function: tsx wraps a function's inner names in a helper
 * that does not exist in the page, and the script would then fail there without a word.
 *
 * It can be installed more than once (the Nightscout address is added later): every copy adds its
 * strings to one shared list, and only the first one does the work. The list is applied longest
 * first, so a whole address is replaced before any part of it can be.
 */
const MASK_SCRIPT = String.raw`(masks) => {
  const all = (window.__phantomMasks = (window.__phantomMasks || []).concat(masks));
  all.sort((a, b) => b.find.length - a.find.length);
  if (window.__phantomMask) return;
  const ip = /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?::\d+)?\b/g;
  const swap = (s) => {
    let out = s;
    for (const m of window.__phantomMasks) out = out.split(m.find).join(m.put);
    return out.replace(ip, '192.0.2.10');
  };
  const ATTRS = ['title', 'aria-label', 'placeholder', 'value', 'href', 'alt'];
  const fixText = (n) => {
    const t = n.nodeValue || '';
    const s = swap(t);
    if (s !== t) n.nodeValue = s;
  };
  const fix = (root) => {
    if (root.nodeType === Node.TEXT_NODE) return fixText(root);
    if (!(root instanceof Element)) return;
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE) fixText(n);
      for (const a of ATTRS) {
        const v = el.getAttribute(a);
        if (v === null) continue;
        const s = swap(v);
        if (s !== v) el.setAttribute(a, s);
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const s = swap(el.value);
        if (s !== el.value) el.value = s;
      }
    }
  };
  const start = () => {
    fix(document.body);
    document.title = swap(document.title);
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'childList') for (const n of r.addedNodes) fix(n);
        else fix(r.target);
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
  };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
  window.__phantomMask = () => fix(document.body);
}`;

function maskScript(masks: Mask[]): { content: string } {
  return { content: `(${MASK_SCRIPT})(${JSON.stringify(masks)});` };
}

/** Everything a shot could show as text: what is drawn, every input's value and attributes. */
async function pageText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts = [document.title, document.body.innerText];
    for (const e of document.querySelectorAll('*')) {
      for (const a of ['title', 'aria-label', 'placeholder', 'value', 'href', 'alt']) {
        const v = e.getAttribute(a);
        if (v !== null) parts.push(v);
      }
      if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) parts.push(e.value);
    }
    return parts.join('\n');
  });
}

const PRIVATE_IP = /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/;

function leaks(text: string, masks: Mask[]): string[] {
  const found = masks.filter((m) => text.includes(m.find)).map((m) => `"${m.find}"`);
  if (PRIVATE_IP.test(text)) found.push('a private network address');
  return found;
}

// ---------------------------------------------------------------- the page

/** Only reads: any other call to the API is stopped, bar a login typed by a person. */
async function readOnly(context: BrowserContext, blocked: string[]): Promise<void> {
  await context.route('**/api/**', async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (req.method() === 'GET' || p === '/api/login') return route.continue();
    blocked.push(`${req.method()} ${p}`);
    return route.abort('blockedbyclient');
  });
}

async function find(page: Page, t: Target) {
  const all = page.locator(t.css);
  const l = t.text !== undefined ? all.filter({ hasText: t.text }) : all;
  return (await l.count()) > 0 ? l.first() : null;
}

async function openTab(page: Page, tab: Shot['tab']): Promise<void> {
  await page.locator(`.tabs button[data-tab="${tab}"]`).click();
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function closeDialogs(page: Page): Promise<void> {
  // Closed from script, never by a click on one of its buttons: nothing is sent.
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('dialog[open]')) {
      if (d.id !== 'login') (d as HTMLDialogElement).close();
    }
  });
  await page.waitForTimeout(200);
}

async function auth(page: Page): Promise<{ required: boolean; ok: boolean }> {
  return page.evaluate(async () => {
    const r = await fetch('/api/auth');
    return (await r.json()) as { required: boolean; ok: boolean };
  });
}

// ---------------------------------------------------------------- main

async function main(): Promise<void> {
  if (opt.list) {
    for (const s of SHOTS) console.log(s.name);
    return;
  }
  if (opt.url === undefined) {
    console.error('Give the page: --url http://<host>:<port>   (see README.md)');
    process.exit(2);
  }
  const base = new URL(opt.url);
  const scheme = opt.scheme === 'dark' ? 'dark' : 'light';
  const suffix = scheme === 'dark' ? '-dark' : '';
  const only = opt.only?.split(',').map((s) => s.trim());
  const outDir = path.resolve(opt.out);
  mkdirSync(outDir, { recursive: true });
  const authDir = path.join(HERE, '.auth');
  mkdirSync(authDir, { recursive: true });
  const stateFile = path.join(authDir, `${base.host.replace(/[^a-z0-9.-]/gi, '_')}.json`);

  const masks = loadMasks();
  // The page's own address is private too: it is where Phantom runs on someone's network.
  for (const v of [base.host, base.hostname]) {
    if (v !== 'localhost' && !masks.some((m) => m.find === v)) {
      masks.push({ find: v, put: 'phantom.example.com' });
    }
  }

  const browser = await chromium.launch({
    headless: opt.headless,
    ...(opt.browser === 'chromium' ? {} : { channel: opt.browser }),
  });
  const device = {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    colorScheme: scheme,
    reducedMotion: 'reduce',
    // The page shows times in the browser's zone; this makes it the patient's.
    ...(opt.timezone !== undefined ? { timezoneId: opt.timezone } : {}),
  } as const;
  const blocked: string[] = [];

  // The login screen: a context with no session always shows it, and nothing is typed in it.
  const wantLogin = only === undefined || only.includes('login');
  if (wantLogin) {
    const fresh = await browser.newContext(device);
    await readOnly(fresh, blocked);
    await fresh.addInitScript(maskScript(masks));
    const p = await fresh.newPage();
    await p.goto(base.href);
    const a = await auth(p);
    if (a.required) {
      await p.locator('#login[open]').waitFor({ timeout: 15_000 });
      await p.waitForTimeout(500);
      await shoot(p, path.join(outDir, `login${suffix}.png`), masks);
    } else {
      console.log('login: skipped, this Phantom has no password');
    }
    await fresh.close();
  }

  const context = await browser.newContext({
    ...device,
    ...(existsSync(stateFile) ? { storageState: stateFile } : {}),
  });
  await readOnly(context, blocked);
  await context.addInitScript(maskScript(masks));
  const page = await context.newPage();
  await page.goto(base.href);

  const a = await auth(page);
  if (a.required && !a.ok) {
    const minutes = Number(opt['login-wait']);
    console.log(
      `\n>>> Phantom wants its password. Type it into the Chrome window that just opened ` +
        `(a phone-sized page titled "Phantom"). Waiting up to ${minutes} minutes…\n`,
    );
    const until = Date.now() + minutes * 60_000;
    while (!(await auth(page)).ok) {
      if (Date.now() > until) throw new Error('Nobody logged in; stopping.');
      await page.waitForTimeout(2000);
    }
    await context.storageState({ path: stateFile });
    console.log(
      `Logged in. The session is kept in ${path.relative(REPO, stateFile)} (gitignored).`,
    );
    await page.reload();
  }
  // The Nightscout address shows under Connect: hide it whatever it is.
  const ns = await page.evaluate(async () => {
    const r = await fetch('/api/info');
    if (!r.ok) return null;
    const info = (await r.json()) as { config?: { nightscoutUrl?: string | null } };
    return info.config?.nightscoutUrl ?? null;
  });
  if (typeof ns === 'string' && ns !== '') {
    const u = new URL(ns);
    const extra: Mask[] = [];
    for (const v of [u.host, u.hostname]) {
      if (!masks.some((m) => m.find === v))
        extra.push({ find: v, put: 'your-nightscout.example.com' });
    }
    if (extra.length > 0) {
      masks.push(...extra);
      await context.addInitScript(maskScript(extra));
      await page.reload();
    }
  }
  // Let the first data load and the chart draw.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);

  let saved = 0;
  for (const s of SHOTS) {
    if (only !== undefined && !only.includes(s.name)) continue;
    await openTab(page, s.tab);
    if (s.at !== undefined) {
      const el = await find(page, s.at);
      if (el === null) {
        if (s.optional === true) {
          console.log(`${s.name}: skipped, not on the page now`);
          continue;
        }
        throw new Error(`${s.name}: nothing matches ${JSON.stringify(s.at)}`);
      }
      await el.evaluate((e) => {
        e.scrollIntoView({ block: 'start' });
        window.scrollBy(0, -12);
      });
    }
    if (s.open !== undefined) {
      const el = await find(page, s.open);
      if (el === null) {
        if (s.optional === true) {
          console.log(`${s.name}: skipped, nothing to open now`);
          continue;
        }
        throw new Error(`${s.name}: nothing to open at ${JSON.stringify(s.open)}`);
      }
      await el.click();
      const opened = await page
        .locator('dialog[open]')
        .first()
        .waitFor({ timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      if (!opened) {
        // Some tiles answer with a message instead, e.g. a profile switch with no profile read.
        if (s.optional === true) {
          console.log(`${s.name}: skipped, no dialog opened`);
          continue;
        }
        throw new Error(`${s.name}: no dialog opened`);
      }
      // Off the dialog, so no button in it is drawn as hovered.
      await page.mouse.move(1, 1);
      if (s.end === true) {
        await page.evaluate(() => {
          for (const e of document.querySelectorAll('dialog[open], dialog[open] *')) {
            if (e.scrollHeight > e.clientHeight) e.scrollTop = e.scrollHeight;
          }
        });
      }
    }
    await page.waitForTimeout((s.settle ?? 0.6) * 1000);
    await shoot(page, path.join(outDir, `${s.name}${suffix}.png`), masks);
    saved++;
    if (s.open !== undefined) await closeDialogs(page);
  }

  await browser.close();
  console.log(`\n${saved} shots in ${path.relative(REPO, outDir) || outDir}.`);
  if (blocked.length > 0) {
    console.log(`Blocked, so nothing changed: ${[...new Set(blocked)].join(', ')}`);
  }
  console.log('Now open every picture and look at it before committing.');
}

async function shoot(page: Page, file: string, masks: Mask[]): Promise<void> {
  await page.evaluate(() =>
    (window as unknown as { __phantomMask?: () => void }).__phantomMask?.(),
  );
  const found = leaks(await pageText(page), masks);
  if (found.length > 0) {
    throw new Error(`${path.basename(file)}: not saved, the page still shows ${found.join(', ')}`);
  }
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
  console.log(`saved ${path.basename(file)}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
