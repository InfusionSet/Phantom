/**
 * AndroidAPS: pairing and arming (shown under Connect) and the commands Phantom can send to
 * AndroidAPS itself (shown under Act).
 */
import { call } from './api';
import { button, clock, confirmDialog, Declined, guarded, h, toast, when } from './dom';
import { openForm, type ChoiceField, type FormSpec, type Values } from './form';

interface CommandResult {
  status: string;
  reason?: string;
}

interface AapsResult {
  ok: boolean;
  via: 'signed' | 'record';
  message: string;
  preview?: { bolusId: number; lines: { role: string; text: string }[] };
  prepare?: CommandResult;
  commit?: CommandResult;
}

export interface AapsStatus {
  setup: 'signed' | 'records';
  pairing:
    | { paired: false }
    | {
        paired: true;
        clientId: string;
        role: string;
        name: string | null;
        pairedAt: number;
        confirmed: boolean;
        waitingForKeyExchange: boolean;
        handedToken: boolean;
        commandsSent: number;
      };
  armed: { until: number } | null;
  passwordSet: boolean;
  lastCommand: { at: number; command: string; result: AapsResult } | null;
  checkedAgainst: string;
  missing: string[];
}

const via: ChoiceField = {
  type: 'choice',
  name: 'via',
  label: 'Send it',
  style: 'select',
  value: 'auto',
  options: [
    { value: 'auto', label: 'The best way available (signed if paired)' },
    { value: 'record', label: 'As a Nightscout record' },
    { value: 'signed', label: 'Signed, through client control (paired only)' },
  ],
};

/** Only these values of a form, for the query. */
function pick(v: Values, ...names: string[]): Values {
  const out: Values = {};
  for (const n of names) if (v[n] !== undefined) out[n] = v[n];
  return out;
}

const yesNo = (name: string, label: string, hint: string): ChoiceField => ({
  type: 'choice',
  name,
  label,
  style: 'segmented',
  value: 'true',
  options: [
    { value: 'true', label: 'Yes' },
    { value: 'false', label: 'No' },
  ],
  hint,
});

/** Asks before a command that makes AndroidAPS deliver insulin; throws Declined on no. */
async function confirmDelivery(what: string): Promise<void> {
  const yes = await confirmDialog({
    title: 'Deliver insulin?',
    text: `AndroidAPS will ${what} through its pump. Use a bench phone with the virtual pump: Phantom’s patient is not a person.`,
    yes: 'Deliver',
  });
  if (!yes) throw new Declined();
}

interface Tile {
  title: string;
  blurb: string;
  /** Why it cannot be used now, if it cannot. */
  blocked?: string;
  open: () => void;
}

export class Aaps {
  private status: AapsStatus | null = null;

  constructor(
    private readonly connectRoot: HTMLElement,
    private readonly actRoot: HTMLElement,
    private readonly onStatus: (text: string, ok: boolean) => void,
  ) {}

  async refresh(): Promise<void> {
    this.status = await call<AapsStatus>('GET', '/api/aaps');
    const p = this.status.pairing;
    this.onStatus(
      p.paired ? `AndroidAPS: paired as ${p.role}` : 'AndroidAPS: not paired',
      p.paired && !p.waitingForKeyExchange,
    );
    this.showConnect(this.status);
    this.showAct(this.status);
  }

  private async send(path: string, v: Values): Promise<void> {
    const q = new URLSearchParams();
    for (const [k, val] of Object.entries(v))
      if (val !== undefined && val !== '') q.set(k, String(val));
    const query = q.toString();
    const r = await call<AapsResult>('POST', `/api/aaps/${path}${query !== '' ? `?${query}` : ''}`);
    const lines = r.preview?.lines.map((l) => l.text).join(' · ');
    toast(`${r.message}${lines !== undefined && lines !== '' ? `: ${lines}` : ''}`, !r.ok);
    await this.refresh();
  }

  // ---------------------------------------------------------------- Connect

  private showConnect(s: AapsStatus): void {
    const p = s.pairing;
    const parts: (HTMLElement | null)[] = [];

    parts.push(
      h(
        'p',
        { class: `status-line ${p.paired ? 'ok' : 'off'}` },
        h('i', {}),
        p.paired
          ? `Paired as ${p.role}${p.name !== null ? ` (“${p.name}”)` : ''} since ${when(p.pairedAt)}` +
              (p.waitingForKeyExchange ? '. Waiting for AndroidAPS to answer.' : '.')
          : 'Not paired.',
      ),
      h(
        'p',
        { class: 'muted' },
        s.setup === 'signed'
          ? 'Phantom’s commands go to AndroidAPS signed, through its own client control, and AndroidAPS answers each one.'
          : 'Pairing is optional. Without it, Phantom’s commands go as Nightscout records, which AndroidAPS takes only when its “allow client control” switch is off. Paired, they go signed, AndroidAPS answers each one, and Phantom can also ask it for a bolus or a temp basal.',
      ),
    );

    if (!p.paired) {
      const pin = h('input', {
        id: 'aaps-pin',
        name: 'pin',
        inputmode: 'numeric',
        autocomplete: 'off',
        placeholder: '8 digits',
        pattern: '[0-9 ]{4,14}',
        required: '',
      });
      const form = h(
        'form',
        { class: 'pair' },
        h(
          'ol',
          { class: 'steps' },
          h('li', {}, 'On the AndroidAPS phone, open Authorized clients and add a client.'),
          h('li', {}, 'Pick a role (Caregiver suits a bench) and the PIN method.'),
          h('li', {}, 'Type the PIN it shows here, within 2 minutes.'),
        ),
        h('label', { for: 'aaps-pin', class: 'field-label' }, 'PIN from AndroidAPS'),
        h(
          'div',
          { class: 'inline-form' },
          pin,
          h('button', { type: 'submit', class: 'primary' }, 'Pair'),
        ),
      );
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        void guarded(async () => {
          toast('Pairing: this takes a few seconds…');
          const r = await call<AapsResult>('POST', '/api/aaps/pair', { pin: pin.value });
          toast(r.message, !r.ok);
          await this.refresh();
        });
      });
      parts.push(form);
    } else {
      parts.push(
        h(
          'div',
          { class: 'button-row' },
          button('Test the link', () => this.send('ping', {})),
          button(
            'Unpair',
            async () => {
              const yes = await confirmDialog({
                title: 'Forget the pairing?',
                text: 'Phantom forgets its pairing with AndroidAPS. To pair again you add a new client on the phone. Remove the old client there too.',
                yes: 'Unpair',
                danger: true,
              });
              if (!yes) return;
              await call('POST', '/api/aaps/unpair');
              toast('Unpaired.');
              await this.refresh();
            },
            'danger',
          ),
        ),
      );
    }

    // Arming: the gate on commands that make AndroidAPS deliver insulin.
    const arming = h('div', { class: 'subcard' }, h('h3', {}, 'Insulin delivery commands'));
    if (!s.passwordSet) {
      arming.append(
        h(
          'p',
          { class: 'muted' },
          'Off. Phantom only tells AndroidAPS to give a bolus or set a temp basal when its page has a password: set PHANTOM_PASSWORD on the container.',
        ),
      );
    } else if (!p.paired) {
      arming.append(h('p', { class: 'muted' }, 'Off until paired.'));
    } else if (s.armed === null) {
      arming.append(
        h(
          'p',
          { class: 'muted' },
          'Not armed. Arming lets Phantom tell AndroidAPS to give a bolus or set a temp basal, for a limited time. Bench phone and virtual pump only.',
        ),
        h(
          'div',
          { class: 'button-row' },
          button('Arm for 30 minutes', async () => {
            await call('POST', '/api/aaps/control/arm?minutes=30');
            await this.refresh();
          }),
        ),
      );
    } else {
      arming.append(
        h(
          'p',
          { class: 'status-line warn' },
          h('i', {}),
          `Armed until ${clock(s.armed.until)}: bolus and temp basal commands will be sent.`,
        ),
        h(
          'div',
          { class: 'button-row' },
          button('Disarm now', async () => {
            await call('POST', '/api/aaps/control/disarm');
            await this.refresh();
          }),
        ),
      );
    }
    parts.push(arming);

    if (s.lastCommand !== null) {
      parts.push(
        h(
          'p',
          { class: 'muted small' },
          `Last command: ${s.lastCommand.command} at ${clock(s.lastCommand.at)}. ${s.lastCommand.result.message}`,
        ),
      );
    }
    parts.push(h('p', { class: 'muted small' }, `Protocol checked against ${s.checkedAgainst}.`));
    this.connectRoot.replaceChildren(...parts.filter((x): x is HTMLElement => x !== null));
  }

  // ---------------------------------------------------------------- Act

  private showAct(s: AapsStatus): void {
    const paired = s.pairing.paired;
    const armed = s.armed !== null;
    const tiles: Tile[] = [
      {
        title: 'Enter carbs',
        blurb: 'A carb entry in AndroidAPS that the patient never eats',
        open: () => openForm(this.carbs()),
      },
      {
        title: 'Temp target',
        blurb: 'Raise or lower the glucose the loop aims for',
        open: () => openForm(this.tempTarget()),
      },
      {
        title: 'Profile switch',
        blurb: 'Another profile, or the same one stronger or weaker',
        open: () => void guarded(async () => openForm(await this.profileSwitch(paired))),
      },
      {
        title: 'Loop mode',
        blurb: 'Closed, open, suspended, or the pump disconnected',
        open: () => openForm(this.loopMode()),
      },
      {
        title: 'Bolus',
        blurb: 'AndroidAPS gives insulin through its pump',
        ...(paired ? {} : { blocked: 'Needs pairing: see Connect' }),
        open: () => openForm(this.bolus(armed)),
      },
      {
        title: 'Bolus wizard',
        blurb: 'AndroidAPS works out the dose from carbs, glucose and insulin on board',
        ...(paired ? {} : { blocked: 'Needs pairing: see Connect' }),
        open: () => openForm(this.wizard(armed)),
      },
      {
        title: 'Temp basal',
        blurb: 'A different basal rate for a while, or back to the profile',
        ...(paired ? {} : { blocked: 'Needs pairing: see Connect' }),
        open: () => openForm(this.tempBasal(armed)),
      },
    ];
    this.actRoot.replaceChildren(
      h('h3', {}, 'Tell AndroidAPS'),
      h(
        'p',
        { class: 'group-about' },
        paired
          ? 'Commands to the loop itself, signed through AndroidAPS’s client control.'
          : 'Commands to the loop itself. Not paired, so they go as Nightscout records: AndroidAPS takes those only with its “allow client control” switch off.',
      ),
      h(
        'div',
        { class: 'tiles' },
        ...tiles.map((t) => {
          const b = h(
            'button',
            { type: 'button', class: 'tile loop' },
            h('strong', {}, t.title),
            h('span', {}, t.blocked ?? t.blurb),
          );
          if (t.blocked !== undefined) b.disabled = true;
          b.addEventListener('click', t.open);
          return b;
        }),
      ),
    );
  }

  private carbs(): FormSpec {
    return {
      title: 'Enter carbs in AndroidAPS',
      intro:
        'Puts a carb entry into AndroidAPS. The patient does not eat anything: use Eat for that. This is how you test a wrong or forgotten carb count.',
      fields: [
        {
          type: 'number',
          name: 'grams',
          label: 'Carbs',
          unit: 'g',
          min: 1,
          max: 250,
          step: 1,
          value: 20,
        },
        {
          type: 'number',
          name: 'at',
          label: 'When',
          unit: 'min from now',
          min: -180,
          max: 180,
          step: 1,
          value: 0,
          hint: '0 for now. Negative for carbs entered late.',
        },
        via,
      ],
      loop: () => ({
        tone: 'loop',
        text: 'The loop is told about carbs the patient does not get.',
      }),
      submit: (v) => `Enter ${typeof v['grams'] === 'number' ? v['grams'] : ''} g`,
      onSubmit: (v) => this.send('carbs', v),
    };
  }

  private tempTarget(): FormSpec {
    const setting = (v: Values): boolean => v['action'] !== 'cancel';
    return {
      title: 'Temp target',
      intro:
        'For a while the loop aims for this glucose instead of its usual target: higher before exercise, lower before a meal.',
      fields: [
        {
          type: 'choice',
          name: 'action',
          label: 'Do',
          style: 'segmented',
          value: 'set',
          options: [
            { value: 'set', label: 'Set a temp target' },
            { value: 'cancel', label: 'End the temp target' },
          ],
        },
        {
          type: 'number',
          showIf: setting,
          name: 'target',
          label: 'Aim for',
          unit: 'mg/dL',
          min: 72,
          max: 270,
          step: 1,
          value: 140,
        },
        {
          type: 'number',
          showIf: setting,
          name: 'minutes',
          label: 'How long',
          unit: 'min',
          min: 5,
          max: 1440,
          step: 5,
          value: 60,
        },
        {
          type: 'choice',
          showIf: setting,
          name: 'reason',
          label: 'Reason, as AndroidAPS records it',
          style: 'select',
          value: 'Custom',
          options: [
            { value: 'Custom', label: 'Custom' },
            { value: 'Activity', label: 'Activity' },
            { value: 'Eating Soon', label: 'Eating soon' },
            { value: 'Hypo', label: 'Hypo' },
          ],
        },
        via,
      ],
      loop: (v) => ({
        tone: 'loop',
        text: setting(v)
          ? 'The loop aims for this target until it runs out.'
          : 'The loop goes back to its usual target now.',
      }),
      submit: (v) => (setting(v) ? 'Set temp target' : 'End temp target'),
      onSubmit: (v) =>
        setting(v)
          ? this.send('temp-target', pick(v, 'target', 'minutes', 'reason', 'via'))
          : this.send('temp-target/cancel', pick(v, 'via')),
    };
  }

  /** The profiles come from the newest profile document Phantom read from Nightscout. */
  private async profileSwitch(paired: boolean): Promise<FormSpec> {
    let names: string[] = [];
    let current: string | undefined;
    let read = false;
    try {
      const doc = await call<{ store?: Record<string, unknown>; defaultProfile?: string }>(
        'GET',
        '/api/nightscout/profile',
      );
      names = Object.keys(doc.store ?? {});
      current = doc.defaultProfile;
      read = true;
    } catch {
      // No profile read yet: only "the profile in use" is offered.
    }
    const options = [
      ...(paired
        ? [
            {
              value: '',
              label: 'The profile in use',
              hint: 'Only the strength or the length changes.',
            },
          ]
        : []),
      ...names.map((n) => ({
        value: n,
        label: n,
        ...(n === current ? { hint: 'Nightscout’s default profile.' } : {}),
      })),
    ];
    if (options.length === 0) {
      throw new Error(
        (read
          ? 'No profile to switch to: the profile document Phantom read from Nightscout names none'
          : 'No profile to switch to: Phantom has not read one from Nightscout') +
          ', and “the profile in use” needs pairing.',
      );
    }
    return {
      title: 'Profile switch',
      intro:
        'Switches AndroidAPS to a profile, or scales the one in use: 120 % means 20 % more basal and stronger ratios.',
      fields: [
        {
          type: 'choice',
          name: 'name',
          label: 'Profile',
          style: options.length > 4 ? 'select' : 'list',
          value: options[0]?.value ?? '',
          options,
        },
        {
          type: 'number',
          name: 'percent',
          label: 'Strength',
          unit: '%',
          min: 10,
          max: 500,
          step: 5,
          value: 100,
          hint: '100 is the profile as it is.',
        },
        {
          type: 'number',
          name: 'minutes',
          label: 'How long',
          unit: 'min',
          min: 0,
          max: 10080,
          step: 5,
          value: 0,
          hint: '0 means until the next switch.',
        },
        via,
      ],
      describe: (v) => {
        const p = typeof v['percent'] === 'number' ? v['percent'] : 100;
        return p === 100 ? '' : `Basal ${p} % of the profile’s, and the ratios scaled to match.`;
      },
      loop: () => ({ tone: 'loop', text: 'The loop doses by the new profile.' }),
      submit: 'Switch profile',
      onSubmit: (v) => this.send('profile-switch', pick(v, 'name', 'percent', 'minutes', 'via')),
    };
  }

  private loopMode(): FormSpec {
    return {
      title: 'Loop mode',
      intro: 'Switches how AndroidAPS runs.',
      fields: [
        {
          type: 'choice',
          name: 'mode',
          label: 'Mode',
          style: 'list',
          value: 'closed',
          options: [
            { value: 'closed', label: 'Closed loop', hint: 'AndroidAPS doses by itself.' },
            { value: 'open', label: 'Open loop', hint: 'It suggests; a person has to confirm.' },
            { value: 'lgs', label: 'Low-glucose suspend', hint: 'It only cuts insulin when low.' },
            { value: 'suspended', label: 'Suspended', hint: 'The loop stops making changes.' },
            {
              value: 'disconnected',
              label: 'Pump disconnected',
              hint: 'As if the pump were taken off.',
            },
          ],
        },
        {
          type: 'number',
          name: 'minutes',
          label: 'How long',
          unit: 'min',
          min: 0,
          max: 10080,
          step: 5,
          value: 0,
          hint: '0 means until you change it.',
        },
        via,
      ],
      submit: 'Set loop mode',
      onSubmit: (v) => this.send('loop-mode', v),
    };
  }

  private bolus(armed: boolean): FormSpec {
    return {
      title: 'Bolus through AndroidAPS',
      intro:
        'AndroidAPS checks the dose against its own limits and delivers it through its pump. The patient gets the insulin when the loop’s record of it reaches Nightscout.',
      fields: [
        {
          type: 'number',
          name: 'units',
          label: 'Insulin',
          unit: 'U',
          min: 0.05,
          max: 25,
          step: 0.05,
          value: 1,
        },
        {
          type: 'choice',
          name: 'preview',
          label: 'Step',
          style: 'segmented',
          value: 'true',
          options: [
            { value: 'true', label: 'Preview only' },
            { value: 'false', label: 'Deliver' },
          ],
          hint: armed
            ? 'A preview asks AndroidAPS what it would do and delivers nothing.'
            : 'Delivering needs arming first (under Connect). A preview asks AndroidAPS what it would do and delivers nothing.',
        },
      ],
      loop: () => ({ tone: 'loop', text: 'The loop does this itself, so it knows.' }),
      submit: (v) => (v['preview'] === 'false' ? 'Deliver bolus' : 'Preview bolus'),
      onSubmit: async (v) => {
        if (v['preview'] === 'false') await confirmDelivery(`give a ${String(v['units'])} U bolus`);
        await this.send('bolus', v);
      },
    };
  }

  private wizard(armed: boolean): FormSpec {
    return {
      title: 'Bolus wizard',
      intro:
        'AndroidAPS’s own bolus calculator works out a dose from the carbs, its glucose and what is on board, and caps it by its limits.',
      fields: [
        {
          type: 'number',
          name: 'carbs',
          label: 'Carbs',
          unit: 'g',
          min: 0,
          max: 250,
          step: 1,
          value: 40,
        },
        {
          type: 'number',
          name: 'bg',
          label: 'Glucose',
          unit: 'mg/dL',
          min: 0,
          max: 600,
          step: 1,
          optional: true,
          placeholder: 'AndroidAPS’s own',
          hint: 'Leave empty for the glucose AndroidAPS has.',
        },
        {
          type: 'number',
          name: 'percent',
          label: 'Share of the worked-out dose',
          unit: '%',
          min: 10,
          max: 200,
          step: 5,
          value: 100,
        },
        yesNo('useBg', 'Correct for glucose', 'Adds a correction toward the target.'),
        yesNo('useIob', 'Count insulin on board', 'Takes off insulin still acting.'),
        yesNo('useCob', 'Count carbs on board', 'Adds carbs not yet absorbed.'),
        yesNo('useTrend', 'Use the trend', 'Allows for where glucose is heading.'),
        {
          type: 'choice',
          name: 'preview',
          label: 'Step',
          style: 'segmented',
          value: 'true',
          options: [
            { value: 'true', label: 'Preview only' },
            { value: 'false', label: 'Deliver' },
          ],
          hint: armed
            ? 'A preview shows the dose AndroidAPS works out and delivers nothing.'
            : 'Delivering needs arming first (under Connect). A preview shows the dose AndroidAPS works out and delivers nothing.',
        },
      ],
      loop: () => ({ tone: 'loop', text: 'The loop does this itself, so it knows.' }),
      submit: (v) => (v['preview'] === 'false' ? 'Deliver wizard bolus' : 'Preview wizard bolus'),
      onSubmit: async (v) => {
        if (v['preview'] === 'false') {
          await confirmDelivery(`give the bolus its wizard works out for ${String(v['carbs'])} g`);
        }
        await this.send('wizard', v);
      },
    };
  }

  private tempBasal(armed: boolean): FormSpec {
    const setting = (v: Values): boolean => v['action'] !== 'cancel';
    return {
      title: 'Temp basal',
      intro:
        'AndroidAPS sets its pump to this basal rate for a while, as the loop does. The loop may change it again at its next run.',
      fields: [
        {
          type: 'choice',
          name: 'action',
          label: 'Do',
          style: 'segmented',
          value: 'set',
          options: [
            { value: 'set', label: 'Set a temp basal' },
            { value: 'cancel', label: 'End the temp basal' },
          ],
          ...(armed ? {} : { hint: 'Setting one needs arming first (under Connect).' }),
        },
        {
          type: 'number',
          showIf: setting,
          name: 'rate',
          label: 'Rate',
          unit: 'U/h',
          min: 0,
          max: 15,
          step: 0.05,
          value: 0.5,
          hint: '0 stops basal for the time.',
        },
        {
          type: 'number',
          showIf: setting,
          name: 'minutes',
          label: 'How long',
          unit: 'min',
          min: 15,
          max: 1440,
          step: 15,
          value: 30,
        },
      ],
      loop: (v) => ({
        tone: 'loop',
        text: setting(v)
          ? 'The loop does this itself, so it knows.'
          : 'The pump goes back to the profile’s basal.',
      }),
      submit: (v) => (setting(v) ? 'Set temp basal' : 'End temp basal'),
      onSubmit: async (v) => {
        if (!setting(v)) return this.send('temp-basal/cancel', {});
        await confirmDelivery(
          `run a temp basal of ${String(v['rate'])} U/h for ${String(v['minutes'])} min`,
        );
        await this.send('temp-basal', pick(v, 'rate', 'minutes'));
      },
    };
  }
}
