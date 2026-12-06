import 'uplot/dist/uPlot.min.css';
import './style.css';
import { api, type Info, type State } from './api';
import { Aaps } from './aaps';
import { Act } from './act';
import { Connect } from './connect';
import { $, button, guarded, h } from './dom';
import { Life } from './life';
import { Seed } from './seed';
import { Tune } from './tune';
import { Watch } from './watch';

const REFRESH_MS = 30_000;
const TABS = ['watch', 'act', 'tune', 'connect'];
const wide = matchMedia('(min-width: 1100px)');

let hours = 6;
let info: Info | null = null;
let running: boolean | null = null;

// ---------------------------------------------------------------- sections

/**
 * On a phone each section is a screen, picked from the bar at the bottom. On a wide screen Watch
 * is always on the left and the other three share the right, so "watch" there means "act".
 */
let chosen = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'watch';

function showTab(): void {
  const tab = wide.matches && chosen === 'watch' ? 'act' : chosen;
  document.body.dataset['tab'] = tab;
  for (const b of document.querySelectorAll<HTMLButtonElement>('.tabs button')) {
    if (b.dataset['tab'] === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}

function openTab(tab: string): void {
  chosen = tab;
  history.replaceState(null, '', `#${tab}`);
  showTab();
  // A new screen on a phone starts at its top; on a wide screen the side scrolls by itself.
  if (wide.matches) document.querySelector('.side')?.scrollTo({ top: 0 });
  else window.scrollTo({ top: 0 });
}

for (const b of document.querySelectorAll<HTMLButtonElement>('.tabs button')) {
  b.addEventListener('click', () => openTab(b.dataset['tab'] ?? 'watch'));
}
wide.addEventListener('change', showTab);
showTab();

// ---------------------------------------------------------------- panels

const watch = new Watch(openTab, () => refresh());
const act = new Act($('act-body'), () => refresh());
const life = new Life($('act-life'), () => refresh());
const tune = new Tune(
  $('tune-body'),
  () => refresh(),
  () => info?.config.timeZone,
);
const connect = new Connect($('ns-status'), $('ns-settings'), $('about'), () => refresh());
const seed = new Seed($('seed-notice'), $('seed-block'), () => refresh());
const aaps = new Aaps($('aaps'), $('act-aaps'), (text, ok) => watch.setAaps(text, ok));

function showSim(s: State): void {
  running = s.running;
  const state = $('sim-state');
  // A patient with no reading yet has never run: it is started, not resumed.
  const fresh = !s.running && s.latest === null;
  state.textContent = s.running ? 'Running' : fresh ? 'Not started' : 'Paused';
  state.className = `sim-state ${s.running ? 'on' : 'off'}`;
  const toggle = $('sim-toggle');
  toggle.hidden = false;
  toggle.textContent = s.running ? 'Pause' : fresh ? 'Start' : 'Resume';
  toggle.className = s.running ? '' : 'primary';

  const notices: HTMLElement[] = [];
  if (!s.modelReady) {
    notices.push(
      h(
        'div',
        { class: 'notice warn' },
        'The patient is not ready yet. Phantom makes no readings until it is.',
      ),
    );
  } else if (s.deterministic) {
    notices.push(
      h(
        'div',
        { class: 'notice info' },
        h(
          'div',
          {},
          h('strong', {}, 'Test mode is on. '),
          'Nothing varies by itself: only what you do changes the patient.',
        ),
        h(
          'div',
          { class: 'button-row' },
          button('Change under Tune', () => openTab('tune')),
        ),
      ),
    );
  }
  $('mode-notice').replaceChildren(...notices);
}

async function refresh(): Promise<void> {
  const [state, hist] = await Promise.all([
    api.state(),
    api.history(hours),
    // AndroidAPS is a side matter: the page works without it.
    aaps.refresh().catch(() => undefined),
    life.refresh().catch(() => undefined),
  ]);
  showSim(state);
  watch.showState(state);
  watch.showHistory(hist, state);
  connect.showLink(state.nightscout);
  seed.setConfigured(state.nightscout.configured);
  watch.showInForce(state.patient !== null ? await api.disturbances().catch(() => null) : null);
}

$('sim-toggle').addEventListener('click', () => {
  void guarded(async () => {
    await (running === true ? api.pause() : api.start());
    await refresh();
  });
});

for (const b of document.querySelectorAll<HTMLButtonElement>('.range button')) {
  b.addEventListener('click', () => {
    hours = Number(b.dataset['hours']);
    for (const o of document.querySelectorAll('.range button')) {
      o.setAttribute('aria-pressed', String(o === b));
    }
    void guarded(refresh);
  });
}

void guarded(async () => {
  const [actions, settings, variability, about, auth] = await Promise.all([
    api.actions(),
    api.settings(),
    api.variability().catch(() => null),
    api.info().catch(() => null),
    api.auth().catch(() => null),
  ]);
  info = about;
  act.show(actions, variability);
  connect.setInfo(about, auth);
  connect.showSettings(settings);
  await Promise.all([tune.load(), life.load(), refresh()]);
  await seed.load();
});

setInterval(() => {
  if (!document.hidden) void guarded(refresh);
}, REFRESH_MS);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void guarded(refresh);
});
