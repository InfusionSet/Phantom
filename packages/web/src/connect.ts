/** Connect: the Nightscout link (its health, what is sent and read) and facts about this Phantom. */
import { api, type Info, type LinkStatus, type Settings } from './api';
import { ago, button, fill, clock, guarded, h, toast, when } from './dom';

function stamp(ms: number | null, never: string): string {
  return ms === null ? never : `${clock(ms)} (${ago(ms)})`;
}

function host(url: string | null | undefined): string | null {
  if (url === null || url === undefined || url === '') return null;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export class Connect {
  private info: Info | null = null;

  constructor(
    private readonly statusRoot: HTMLElement,
    private readonly settingsRoot: HTMLElement,
    private readonly aboutRoot: HTMLElement,
    private readonly refresh: () => Promise<void>,
  ) {}

  setInfo(info: Info | null, auth: { required: boolean } | null): void {
    this.info = info;
    if (info === null) return;
    const rows: [string, string][] = [
      ['Phantom', `version ${info.version}, patient model ${info.modelVersion}`],
      ['Patient’s time zone', info.config.timeZone ?? 'UTC'],
      [
        'Password',
        info.config.password === 'set'
          ? 'set'
          : 'none: anyone who can reach this page can use it (set PHANTOM_PASSWORD to lock it)',
      ],
    ];
    fill(
      this.aboutRoot,
      h('dl', { class: 'rows' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      auth?.required === true
        ? h(
            'div',
            { class: 'button-row' },
            button('Log out', async () => {
              await api.logout();
              location.reload();
            }),
          )
        : null,
    );
  }

  /** The link's health. Drawn again on every refresh. */
  showLink(n: LinkStatus): void {
    if (!n.configured) {
      this.statusRoot.replaceChildren(
        h('p', { class: 'status-line off' }, h('i', {}), 'Not set up.'),
        h(
          'p',
          { class: 'muted' },
          'Phantom is running on its own: it uploads nothing and no loop can see the patient. To connect it, set NIGHTSCOUT_URL and NIGHTSCOUT_TOKEN on the container and restart it. The README says how to make the token.',
        ),
      );
      return;
    }
    const lastGood = Math.max(n.lastUploadAt ?? 0, n.lastPullAt ?? 0, n.lastCheckAt ?? 0);
    const failing = n.lastError !== null && n.lastError.at >= lastGood - 1000;
    const address = host(this.info?.config.nightscoutUrl);
    const headline = failing
      ? h('p', { class: 'status-line bad' }, h('i', {}), `Problem: ${n.lastError?.message ?? ''}`)
      : n.serverVersion === null
        ? h('p', { class: 'status-line off' }, h('i', {}), 'Not checked yet.')
        : h(
            'p',
            { class: 'status-line ok' },
            h('i', {}),
            `Connected to Nightscout ${n.serverVersion}.`,
          );

    const p = n.permissions;
    const can = (collection: string, letter: string): boolean =>
      p !== null && (p[collection] ?? '').includes(letter);
    const abilities: [string, boolean][] =
      p === null
        ? []
        : [
            ['send glucose readings', can('entries', 'c')],
            ['announce carbs to the loop', can('treatments', 'c')],
            ['read what the loop did', can('treatments', 'r') && can('devicestatus', 'r')],
            ['read the profile', can('profile', 'r')],
          ];
    const missing = abilities.filter(([, ok]) => !ok);

    const rows: [string, string | HTMLElement][] = [];
    if (address !== null) rows.push(['Address', address]);
    rows.push(
      [
        'Readings sent',
        stamp(n.lastUploadAt, 'none yet') +
          (n.queued > 0 ? `. ${n.queued} waiting to be sent` : ''),
      ],
      [
        'Loop read',
        `${stamp(n.lastPullAt, 'not yet')}. Holding ${n.treatments} treatments and ${n.devicestatus} loop reports from the last 24 h`,
      ],
      [
        'Profile',
        n.profileAt === null
          ? 'none found, so the patient’s own basal stands in for the schedule'
          : `read, dated ${when(n.profileAt)}`,
      ],
    );
    if (abilities.length > 0) {
      rows.push([
        'The token may',
        h(
          'ul',
          { class: 'abilities' },
          ...abilities.map(([what, ok]) =>
            h('li', { class: ok ? 'yes' : 'no' }, `${ok ? '✓' : '✗'} ${what}`),
          ),
        ),
      ]);
    }
    if (n.lastError !== null && !failing) {
      rows.push([
        'Last problem',
        `${when(n.lastError.at)}: ${n.lastError.message} (recovered since)`,
      ]);
    }

    fill(
      this.statusRoot,
      headline,
      h('dl', { class: 'rows' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      missing.length > 0
        ? h(
            'p',
            { class: 'notice warn' },
            'The token is missing permissions. In Nightscout’s Admin Tools give its role api:entries:create, api:treatments:create and *:*:read.',
          )
        : null,
      h(
        'div',
        { class: 'button-row' },
        button('Check now', async () => {
          this.showLink(await api.checkNightscout());
          toast('Nightscout checked.');
          await this.refresh();
        }),
      ),
    );
  }

  /** What Phantom sends and reads. Drawn at the start and after a save, so typing is not lost. */
  showSettings(s: Settings): void {
    const check = (
      id: string,
      checked: boolean,
      label: string,
      hint: string,
    ): [HTMLElement, HTMLInputElement] => {
      const input = h('input', { type: 'checkbox', id, name: id });
      input.checked = checked;
      return [
        h(
          'label',
          { class: 'check', for: id },
          input,
          h('span', {}, h('strong', {}, label), h('span', { class: 'hint' }, hint)),
        ),
        input,
      ];
    };
    const [uploadRow, upload] = check(
      'c-upload',
      s.nightscout.upload,
      'Send readings to Nightscout',
      'Off: the patient carries on, but the loop gets no new glucose.',
    );
    const [readRow, readBack] = check(
      'c-read',
      s.nightscout.readBack,
      'Read what the loop did',
      'Off: Phantom does not see the loop’s insulin, and the patient gets only its own basal.',
    );
    const device = h('input', {
      type: 'text',
      id: 'c-device',
      name: 'c-device',
      maxlength: '64',
      value: s.nightscout.deviceName,
      'aria-describedby': 'c-device-hint',
    });
    const form = h(
      'form',
      {},
      uploadRow,
      readRow,
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'c-device', class: 'field-label' }, 'Sensor name on readings'),
        device,
        h(
          'p',
          { class: 'hint', id: 'c-device-hint' },
          'Nightscout shows it as the device the readings came from.',
        ),
      ),
      h(
        'div',
        { class: 'form-actions' },
        h('button', { type: 'submit', class: 'primary' }, 'Save'),
      ),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void guarded(async () => {
        this.showSettings(
          await api.saveSettings({
            nightscout: {
              upload: upload.checked,
              readBack: readBack.checked,
              deviceName: device.value,
            },
          }),
        );
        toast('Saved.');
        await this.refresh();
      });
    });
    this.settingsRoot.replaceChildren(form);
  }
}
