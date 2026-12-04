/**
 * Filling in Nightscout's glucose history. A fresh Nightscout has no past, so its reports and the
 * loop's statistics have nothing to show; Phantom can write a few weeks of made-up readings before
 * the first real one.
 *
 * The server says when it is worth offering (GET /api/nightscout/seed). This shows the offer as a
 * notice that can be dismissed, asks before starting, shows progress, and can remove the readings
 * again. On a Phantom without those routes, or with no Nightscout, nothing is shown.
 */
import { api, NotFound, type SeedOffer, type SeedStatus } from './api';
import { button, clock, confirmDialog, fill, guarded, h, toast, when } from './dom';
import { openForm } from './form';

const DISMISSED = 'phantom.seed-offer-dismissed';
const POLL_MS = 1500;
/** The longest history the server writes. */
const MAX_DAYS = 28;
/** The server sends a day of readings every 2 seconds, to be gentle on Nightscout. */
const SECONDS_A_DAY = 2;

function count(n: number): string {
  return Math.round(n).toLocaleString();
}

function days(n: number): string {
  const whole = Math.round(n);
  if (whole >= 14 && whole % 7 === 0) return `${whole / 7} weeks`;
  return whole === 1 ? '1 day' : `${whole} days`;
}

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "8,001 readings from Nov 6 to Dec 4: 82 % in range, average 132 mg/dL." */
function written(s: SeedStatus): string {
  const st = s.stats;
  const n = st?.count ?? s.done;
  if (n <= 0) return '';
  const span =
    typeof s.from === 'number' && typeof s.to === 'number'
      ? ` from ${day(s.from)} to ${day(s.to)}`
      : '';
  const quality =
    st !== undefined && st !== null
      ? `: ${Math.round(st.inRange)} % in range (70 to 180 mg/dL), average ${Math.round(st.mean)} mg/dL`
      : '';
  return `${count(n)} readings${span}${quality}.`;
}

export class Seed {
  private available = false;
  private configured = true;
  private offer: SeedOffer | null = null;
  private status: SeedStatus | null = null;
  /** A run started from this page, so its end is worth announcing. */
  private started = false;
  private announce = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly notice: HTMLElement,
    private readonly block: HTMLElement,
    private readonly refresh: () => Promise<void>,
  ) {}

  /** With no Nightscout there is nothing to fill in. */
  setConfigured(configured: boolean): void {
    if (configured === this.configured) return;
    this.configured = configured;
    this.draw();
  }

  /** Asks the server whether seeding exists and is worth offering. Never throws. */
  async load(): Promise<void> {
    try {
      this.offer = await api.seedOffer();
      this.available = true;
    } catch (e) {
      // No such route: a Phantom without seeding. Show nothing.
      this.available = false;
      this.offer = null;
      if (!(e instanceof NotFound)) console.debug('Seeding is not available:', e);
    }
    if (this.available) {
      this.status = await api.seedStatus().catch(() => null);
      if (this.status?.running === true) this.poll();
    }
    this.draw();
  }

  private poll(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void (async () => {
        const before = this.status;
        this.status = await api.seedStatus().catch(() => before);
        if (this.status?.running === true) {
          this.draw();
          this.poll();
          return;
        }
        // Finished, or stopped on an error.
        this.announce = this.started && this.failure() === null;
        this.started = false;
        this.offer = await api.seedOffer().catch(() => this.offer);
        this.draw();
        await guarded(this.refresh);
      })();
    }, POLL_MS);
  }

  /** Why the last run stopped, when it stopped on an error. */
  private failure(): string | null {
    const s = this.status;
    if (s === null || s.running) return null;
    const stopped = s.state === undefined ? typeof s.error === 'string' : s.state === 'error';
    return stopped ? (s.error ?? 'It stopped without saying why.') : null;
  }

  private ask(): void {
    const suggested = Math.min(MAX_DAYS, Math.max(1, Math.round(this.offer?.suggestedDays ?? 0)));
    openForm({
      title: 'Fill in glucose history?',
      intro:
        'Phantom writes made-up glucose readings to Nightscout, one every 5 minutes, for the days before its first real reading. They come from this patient living on a pump with no loop: meals, boluses, highs and lows. Glucose only, with no insulin or carb records. They are marked as simulated, never overlap real readings, and can be removed again.',
      fields: [
        {
          type: 'number',
          name: 'days',
          label: 'How far back',
          unit: 'days',
          min: 1,
          max: MAX_DAYS,
          step: 1,
          value: suggested > 0 ? suggested : MAX_DAYS,
          hint: `1 to ${MAX_DAYS} days.`,
        },
      ],
      describe: (v) => {
        const d = v['days'];
        if (typeof d !== 'number' || d <= 0) return '';
        const seconds = d * SECONDS_A_DAY;
        return `About ${count(d * 288)} readings, sent a day at a time. Takes ${seconds < 45 ? 'under a minute' : 'about a minute'}.`;
      },
      submit: (v) => `Fill in ${typeof v['days'] === 'number' ? days(v['days']) : ''}`,
      onSubmit: async (v) => {
        this.status = await api.seedStart(Number(v['days']));
        this.started = true;
        this.announce = false;
        this.draw();
        this.poll();
      },
    });
  }

  private async remove(): Promise<void> {
    const running = this.status?.running === true;
    const yes = await confirmDialog({
      title: running ? 'Stop and remove the history?' : 'Remove the generated history?',
      text: 'Phantom deletes the readings it filled in from Nightscout. Readings from the running patient, and anything else in Nightscout, stay. The Nightscout token must be allowed to delete entries (api:entries:delete).',
      yes: running ? 'Stop and remove' : 'Remove them',
      danger: true,
    });
    if (!yes) return;
    clearTimeout(this.timer);
    const { removed } = await api.seedRemove();
    this.started = false;
    this.announce = false;
    toast(
      typeof removed === 'number'
        ? `${count(removed)} generated readings removed.`
        : 'Generated history removed.',
    );
    this.status = await api.seedStatus().catch(() => null);
    this.offer = await api.seedOffer().catch(() => this.offer);
    this.draw();
    await this.refresh();
  }

  private progress(s: SeedStatus): HTMLElement {
    const bar = h('progress', { 'aria-label': 'Filling in history' });
    if (s.total > 0) {
      bar.max = s.total;
      bar.value = s.done;
    }
    const retrying = typeof s.error === 'string' && s.error !== '';
    return h(
      'div',
      { class: 'progress' },
      bar,
      h(
        'span',
        { class: 'muted small' },
        s.total > 0 ? `${count(s.done)} of ${count(s.total)} readings` : 'Starting…',
        retrying ? `. Nightscout refused a batch, trying again: ${s.error ?? ''}` : '',
      ),
    );
  }

  private draw(): void {
    if (!this.available || !this.configured) {
      this.notice.replaceChildren();
      this.block.replaceChildren();
      this.block.hidden = true;
      return;
    }
    const s = this.status;
    const o = this.offer;
    const running = s?.running === true;
    const failure = this.failure();
    const locked = o?.passwordSet === false;
    const seeded = o?.seeded === true || s?.state === 'done' || (s?.done ?? 0) > 0;
    const needsPassword =
      'Phantom only does this when it has a password: set PHANTOM_PASSWORD on the container and restart it.';

    // ---- the notice at the top of the page
    const notice: HTMLElement[] = [];
    if (running && s !== null) {
      notice.push(
        h(
          'div',
          { class: 'notice info', role: 'status' },
          h('div', {}, h('strong', {}, 'Filling in glucose history'), this.progress(s)),
          h(
            'div',
            { class: 'button-row' },
            button('Stop and remove', () => this.remove()),
          ),
        ),
      );
    } else if (failure !== null) {
      notice.push(
        h(
          'div',
          { class: 'notice bad', role: 'alert' },
          h('div', {}, h('strong', {}, 'Filling in history stopped. '), failure),
          h(
            'div',
            { class: 'button-row' },
            button('Carry on', () => this.ask()),
            button('Remove what was added', () => this.remove()),
          ),
        ),
      );
    } else if (this.announce && s !== null) {
      notice.push(
        h(
          'div',
          { class: 'notice ok', role: 'status' },
          h('div', {}, h('strong', {}, 'History filled in. '), written(s)),
          h(
            'div',
            { class: 'button-row' },
            button('Undo', () => this.remove()),
            button('OK', () => {
              this.announce = false;
              this.draw();
            }),
          ),
        ),
      );
    } else if (o?.offer === true && localStorage.getItem(DISMISSED) === null) {
      const have = o.entryDays ?? 0;
      const want = Math.max(1, Math.round(o.suggestedDays ?? MAX_DAYS));
      notice.push(
        h(
          'div',
          { class: 'notice info' },
          h(
            'div',
            {},
            h(
              'strong',
              {},
              have < 0.05
                ? 'This Nightscout has no glucose history yet. '
                : `This Nightscout has only ${have < 1 ? 'a few hours' : days(have)} of glucose history. `,
            ),
            `Fill in the ${have < 0.05 ? `last ${days(want)}` : `${days(want)} before it`} with made-up readings? Nightscout’s reports and the loop’s statistics then have something to show.`,
            locked ? ` ${needsPassword}` : '',
          ),
          h(
            'div',
            { class: 'button-row' },
            locked ? null : button('Fill in…', () => this.ask(), 'primary'),
            button('Not now', () => {
              localStorage.setItem(DISMISSED, '1');
              this.draw();
            }),
          ),
        ),
      );
    }
    this.notice.replaceChildren(...notice);

    // ---- the block under Connect: always there, so a dismissed offer can be taken up later
    this.block.hidden = false;
    const have = o?.entryDays ?? 0;
    const fillIn = button(failure !== null ? 'Carry on filling in…' : 'Fill in history…', () =>
      this.ask(),
    );
    fillIn.disabled = running || locked;
    const removeIt = seeded
      ? button(running ? 'Stop and remove' : 'Remove generated readings', () => this.remove())
      : null;
    fill(
      this.block,
      h('h3', {}, 'Glucose history'),
      h(
        'p',
        { class: 'muted' },
        'A fresh Nightscout has no past. Phantom can fill in up to 4 weeks of made-up glucose readings before the first real one, marked as simulated, and remove them again.',
      ),
      h(
        'dl',
        { class: 'rows' },
        h('dt', {}, 'Real readings'),
        h(
          'dd',
          {},
          have < 0.05
            ? 'none yet'
            : `go back ${have < 1 ? 'a few hours' : days(have)}${
                typeof o?.earliestEntry === 'number'
                  ? `, to ${when(o.earliestEntry)} ${clock(o.earliestEntry)}`
                  : ''
              }`,
        ),
        h('dt', {}, 'Filled in'),
        h(
          'dd',
          {},
          running
            ? 'being written now'
            : seeded
              ? s !== null && written(s) !== ''
                ? written(s)
                : 'yes'
              : 'nothing',
        ),
      ),
      running && s !== null ? this.progress(s) : null,
      failure !== null ? h('p', { class: 'status-line bad' }, h('i', {}), failure) : null,
      !o?.offer && !seeded && typeof o?.reason === 'string' && have >= 7
        ? h('p', { class: 'muted small' }, 'This Nightscout already has a week or more of history.')
        : null,
      locked ? h('p', { class: 'notice warn' }, needsPassword) : null,
      h('div', { class: 'button-row' }, fillIn, removeIt),
    );
  }
}
