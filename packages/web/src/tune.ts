/**
 * Tune: who the patient is, how much its body varies by itself, where its insulin comes from,
 * and the seed all the randomness comes from.
 */
import { api, type ModelSettings, type PatientInfo, type Settings, type Variability } from './api';
import { kindName } from './catalog';
import { button, confirmDialog, guarded, h, num, pct, toast, when } from './dom';
import { patternWords } from './watch';

/** The two strengths each level stands for (docs/model.md §7.6). */
const LEVELS: Record<string, { drift: number; chaos: number; label: string; about: string }> = {
  off: {
    drift: 0,
    chaos: 0,
    label: 'Off',
    about: 'The body is exactly its settings. On the right basal, glucose stays flat.',
  },
  low: { drift: 0.5, chaos: 0.5, label: 'Low', about: 'A steady person on quiet days.' },
  realistic: {
    drift: 1,
    chaos: 1,
    label: 'Realistic',
    about: 'An ordinary person: resistance wanders, and a few things happen every day.',
  },
  high: {
    drift: 1.6,
    chaos: 2,
    label: 'High',
    about: 'A hard-to-manage person: growth, illness, a rough week. A stress test.',
  },
};

const PRESET_NAMES: [string, string][] = [
  ['adult-average', 'Adult, average'],
  ['adult-sensitive', 'Adult, sensitive to insulin'],
  ['adult-resistant', 'Adult, resistant to insulin'],
  ['adult-high-dose', 'Adult, very resistant (large doses)'],
  ['teen', 'Teenager'],
  ['child', 'Child'],
  ['custom', 'Custom: my own numbers'],
];

const INSULINS: [string, string][] = [
  ['rapid', 'Rapid (lispro, aspart, glulisine)'],
  ['faster-aspart', 'Faster aspart (Fiasp)'],
  ['ultra-rapid-lispro', 'Ultra-rapid lispro (Lyumjev)'],
];

const PATTERNS = ['hhh', 'hhl', 'hlh', 'hll', 'lhh', 'lhl', 'llh'];

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

interface FieldOpts {
  hint?: string;
  unit?: string;
}

function wrap(id: string, label: string, control: HTMLElement, o: FieldOpts = {}): HTMLElement {
  if (o.hint !== undefined) control.setAttribute('aria-describedby', `${id}-hint`);
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id, class: 'field-label' }, label),
    o.unit !== undefined
      ? h('div', { class: 'with-unit' }, control, h('span', { class: 'unit' }, o.unit))
      : control,
    o.hint !== undefined ? h('p', { class: 'hint', id: `${id}-hint` }, o.hint) : null,
  );
}

function numberInput(
  id: string,
  value: number | null,
  min: number,
  max: number,
  step: number | 'any',
  placeholder?: string,
): HTMLInputElement {
  const attrs: Record<string, string> = {
    id,
    name: id,
    type: 'number',
    inputmode: 'decimal',
    min: String(min),
    max: String(max),
    step: String(step),
  };
  if (value !== null) attrs['value'] = String(value);
  if (placeholder !== undefined) attrs['placeholder'] = placeholder;
  else attrs['required'] = '';
  return h('input', attrs);
}

function selectInput(id: string, options: [string, string][], value: string): HTMLSelectElement {
  const s = h('select', { id, name: id });
  for (const [v, text] of options) {
    const o = h('option', { value: v }, text);
    if (v === value) o.selected = true;
    s.append(o);
  }
  return s;
}

/** A row of radio buttons drawn as segments. */
function segmented(
  name: string,
  legend: string,
  options: [string, string][],
  value: string,
  onChange: (v: string) => void,
): HTMLElement {
  return h(
    'fieldset',
    { class: 'field choice segmented' },
    h('legend', { class: 'field-label' }, legend),
    h(
      'div',
      { class: 'options' },
      ...options.map(([v, text]) => {
        const input = h('input', { type: 'radio', name, value: v, id: `${name}-${v}` });
        input.checked = v === value;
        input.addEventListener('change', () => onChange(v));
        return h(
          'label',
          { for: `${name}-${v}`, class: 'option' },
          input,
          h('span', { class: 'option-text' }, h('span', { class: 'option-label' }, text)),
        );
      }),
    ),
  );
}

function perDay(rate: number): string {
  if (rate <= 0) return 'never';
  if (rate >= 0.95) return `about ${num(rate, rate < 3 ? 1 : 0)} a day`;
  const days = 1 / rate;
  if (days < 1.6) return 'most days';
  return `about one every ${num(days, days < 10 ? 0 : -1)} days`;
}

export class Tune {
  constructor(
    private readonly root: HTMLElement,
    private readonly refresh: () => Promise<void>,
    private readonly timeZone: () => string | undefined,
  ) {}

  /** Reads everything again and redraws; used at the start and after each save. */
  async load(): Promise<void> {
    const [s, v, p] = await Promise.all([
      api.settings(),
      api.variability().catch(() => null),
      api.patient().catch(() => null),
    ]);
    this.show(s, v, p);
  }

  show(s: Settings, v: Variability | null, p: PatientInfo | null): void {
    this.root.replaceChildren(
      this.patientCard(s.model, p),
      this.variationCard(s.model, v),
      this.insulinCard(s.model),
      this.seedCard(s),
    );
  }

  private async save(patch: unknown, done: string): Promise<void> {
    await api.saveSettings(patch);
    toast(done);
    await this.load();
    await this.refresh();
  }

  // ---------------------------------------------------------------- the patient

  private patientCard(m: ModelSettings, info: PatientInfo | null): HTMLElement {
    const preset = selectInput('t-preset', PRESET_NAMES, m.preset);
    const numbers = h('p', { class: 'preset-numbers' });
    const custom = h(
      'div',
      { class: 'grid2' },
      wrap('t-weight', 'Weight', numberInput('t-weight', m.weight, 10, 250, 'any'), { unit: 'kg' }),
      wrap('t-basal', 'Basal', numberInput('t-basal', m.basal, 0.05, 10, 'any'), { unit: 'U/h' }),
      wrap('t-isf', 'Correction factor (ISF)', numberInput('t-isf', m.isf, 5, 500, 'any'), {
        unit: 'mg/dL per U',
        hint: 'How far 1 U lowers glucose.',
      }),
      wrap('t-cr', 'Carb ratio', numberInput('t-cr', m.cr, 1, 100, 'any'), {
        unit: 'g per U',
        hint: 'Grams of carbs that 1 U covers.',
      }),
    );
    const insulin = selectInput('t-insulin', INSULINS, m.insulin);
    const dose = h('input', { type: 'checkbox', id: 't-dose', name: 't-dose' });
    dose.checked = m.doseEffects;
    const sync = (): void => {
      const isCustom = preset.value === 'custom';
      custom.hidden = !isCustom;
      for (const i of custom.querySelectorAll('input')) i.disabled = !isCustom;
      const n = info?.presets[preset.value];
      numbers.hidden = isCustom || n === undefined;
      if (n !== undefined) {
        numbers.textContent = `${n.weight} kg · basal ${n.basal} U/h · 1 U lowers glucose ${n.isf} mg/dL (ISF) · 1 U covers ${n.cr} g of carbs (carb ratio)`;
      }
    };
    preset.addEventListener('change', sync);
    sync();

    const form = h(
      'form',
      { class: 'card' },
      h('h3', {}, 'The patient'),
      h(
        'p',
        { class: 'muted' },
        'Phantom builds a body that these numbers are right for. Give AndroidAPS the same numbers in its profile and the loop starts out well tuned; give it different ones to test a wrong profile.',
      ),
      wrap('t-preset', 'Who', preset),
      numbers,
      custom,
      wrap('t-insulin', 'Insulin in the pump', insulin, {
        hint: 'How fast the insulin acts in the patient.',
      }),
      h(
        'label',
        { class: 'check', for: 't-dose' },
        dose,
        h('span', {}, 'Large doses and large meals act slower'),
      ),
      h(
        'p',
        { class: 'hint' },
        'On: a big bolus, or a high basal rate, is absorbed later and longer than a small one, the faster insulins start sooner, and a big meal reaches the blood as a long plateau. Off: every dose and every meal acts at the same speed, as in the published model.',
      ),
      info !== null && info.flags.length > 0
        ? h('p', { class: 'notice warn' }, `Fitting this patient: ${info.flags.join(' ')}`)
        : null,
      h(
        'p',
        { class: 'muted small' },
        (info?.startedAt !== null && info?.startedAt !== undefined
          ? `This patient started ${when(info.startedAt)}. `
          : '') + 'Changing the patient or its insulin starts it over at a steady glucose.',
      ),
      h(
        'div',
        { class: 'form-actions' },
        h('button', { type: 'submit', class: 'primary' }, 'Save patient'),
      ),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const model: Record<string, unknown> = {
        preset: preset.value,
        insulin: insulin.value,
        doseEffects: dose.checked,
      };
      // A preset sets the clinical numbers itself; only a custom patient sends them.
      if (preset.value === 'custom') {
        for (const k of ['weight', 'basal', 'isf', 'cr']) {
          model[k] = Number((form.elements.namedItem(`t-${k}`) as HTMLInputElement).value);
        }
      }
      const same =
        preset.value === m.preset &&
        insulin.value === m.insulin &&
        dose.checked === m.doseEffects &&
        (preset.value !== 'custom' ||
          (model['weight'] === m.weight &&
            model['basal'] === m.basal &&
            model['isf'] === m.isf &&
            model['cr'] === m.cr));
      void guarded(async () => {
        if (same) {
          toast('Nothing changed.');
          return;
        }
        const yes = await confirmDialog({
          title: 'Start the patient over?',
          text: 'A different patient or insulin starts the patient over at a steady glucose. Readings so far stay in Nightscout.',
          yes: 'Save and start over',
        });
        if (yes) await this.save({ model }, 'Patient saved. It has started over.');
      });
    });
    return form;
  }

  // ---------------------------------------------------------------- variation

  private variationCard(m: ModelSettings, v: Variability | null): HTMLElement {
    let level = m.level;
    const base = LEVELS[level] ?? LEVELS['realistic'];
    const drift = numberInput('t-drift', m.drift ?? base?.drift ?? v?.drift ?? 1, 0, 2, 0.1);
    const chaos = numberInput('t-chaos', m.chaos ?? base?.chaos ?? v?.chaos ?? 1, 0, 10, 0.1);
    const about = h('p', { class: 'hint level-about' });
    const happens = h('div', { class: 'happens' });
    const test = h('input', { type: 'checkbox', id: 't-det', name: 't-det' });
    test.checked = m.deterministic;

    const drawHappens = (): void => {
      const c = Number(chaos.value);
      if (v === null || !Number.isFinite(c)) {
        happens.replaceChildren();
        return;
      }
      if (c === 0) {
        happens.replaceChildren(
          h('p', { class: 'muted small' }, 'At chaos 0 nothing happens by itself.'),
        );
        return;
      }
      const rows = Object.entries(v.kinds)
        .map(([kind, k]): [string, number] => [kind, k.rate * c])
        .sort((a, b) => b[1] - a[1]);
      happens.replaceChildren(
        h(
          'p',
          { class: 'muted small' },
          `At chaos ${num(c, 1)} the body does these by itself, on average:`,
        ),
        h(
          'ul',
          { class: 'rates' },
          ...rows.map(([kind, rate]) =>
            h('li', {}, h('span', {}, kindName(kind)), h('span', { class: 'muted' }, perDay(rate))),
          ),
        ),
        h(
          'p',
          { class: 'muted small' },
          'Chaos also makes each meal and each dose absorb a little differently from the last, and each new infusion site a little faster or slower.',
        ),
      );
    };
    const describe = (): void => {
      const l = LEVELS[level];
      const d = Number(drift.value);
      const c = Number(chaos.value);
      const custom = l !== undefined && (d !== l.drift || c !== l.chaos);
      about.textContent = (l?.about ?? '') + (custom ? ' You have changed its numbers below.' : '');
      drawHappens();
    };
    const levelPicker = segmented(
      't-level',
      'How much the body varies by itself',
      Object.entries(LEVELS).map(([k, l]): [string, string] => [k, l.label]),
      level,
      (next) => {
        level = next;
        const l = LEVELS[next];
        if (l !== undefined) {
          drift.value = String(l.drift);
          chaos.value = String(l.chaos);
        }
        describe();
      },
    );
    drift.addEventListener('input', describe);
    chaos.addEventListener('input', describe);
    describe();

    const pattern = selectInput(
      't-pattern',
      [
        ['draw', 'Picked at random from the seed'],
        ...PATTERNS.map((c): [string, string] => [c, cap(patternWords(c))]),
      ],
      m.pattern,
    );

    const form = h(
      'form',
      { class: 'card' },
      h('h3', {}, 'How much the body varies'),
      h(
        'p',
        { class: 'muted' },
        'A real body is never exactly its profile. This is what the loop has to cope with, in two parts.',
      ),
      levelPicker,
      about,
      h(
        'div',
        { class: 'grid2' },
        wrap('t-drift', 'Resistance drift', drift, {
          hint: '0 to 2. How far insulin resistance moves through the day and from one day to the next: the daily pattern, the dawn rise and slow wandering. At 0 the body needs exactly its set basal.',
        }),
        wrap('t-chaos', 'Chaos', chaos, {
          hint: '0 to 10. How often things happen that nobody tells the loop, and how hard they hit. At 0 none do.',
        }),
      ),
      h(
        'details',
        { class: 'more' },
        h('summary', {}, 'What happens by itself at this chaos'),
        happens,
      ),
      wrap('t-pattern', 'Time of day this patient resists insulin', pattern, {
        hint: 'People differ: most are more resistant at some time of day. The dawn rise comes on top.',
      }),
      v === null
        ? null
        : v.patternCurve !== null
          ? this.patternChart(v, v.patternCurve)
          : h(
              'p',
              { class: 'muted small' },
              'Test mode is on, so there is no daily pattern now: insulin works the same at every hour.',
            ),
      h(
        'label',
        { class: 'check', for: 't-det' },
        test,
        h(
          'span',
          {},
          h('strong', {}, 'Test mode'),
          h(
            'span',
            { class: 'hint' },
            'Switches off all drift, all random events, and sensor noise and faults, whatever is set above. Only what you do changes the patient, so a run can be repeated exactly.',
          ),
        ),
      ),
      h(
        'div',
        { class: 'form-actions' },
        h('button', { type: 'submit', class: 'primary' }, 'Save variation'),
      ),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const l = LEVELS[level];
      const d = Number(drift.value);
      const c = Number(chaos.value);
      void guarded(() =>
        this.save(
          {
            model: {
              level,
              // null keeps the level's own strength.
              drift: l !== undefined && d === l.drift ? null : d,
              chaos: l !== undefined && c === l.chaos ? null : c,
              pattern: pattern.value,
              deterministic: test.checked,
            },
          },
          'Variation saved.',
        ),
      );
    });
    return form;
  }

  /** The daily pattern as 24 bars, one an hour, with the hour it is for the patient marked. */
  private patternChart(v: Variability, curve: number[]): HTMLElement {
    const max = Math.max(1.4, ...curve);
    let hourNow = new Date().getHours();
    const tz = this.timeZone();
    if (tz !== undefined) {
      try {
        hourNow =
          Number(
            new Intl.DateTimeFormat('en-GB', {
              hour: '2-digit',
              hourCycle: 'h23',
              timeZone: tz,
            }).format(new Date()),
          ) % 24;
      } catch {
        // An unknown zone: the browser's hour will do.
      }
    }
    return h(
      'figure',
      { class: 'pattern' },
      h(
        'figcaption',
        {},
        `Now: ${cap(patternWords(v.pattern))}. Insulin sensitivity by hour, from this pattern alone (100 % is the day’s average):`,
      ),
      h(
        'div',
        {
          class: 'bars',
          role: 'img',
          'aria-label': `Insulin sensitivity through the day: ${patternWords(v.pattern)}.`,
        },
        h('i', { class: 'baseline', style: `bottom:${(1 / max) * 100}%` }),
        ...curve.map((f, hour) =>
          h('span', {
            class: `bar${hour === hourNow ? ' now' : ''}${f < 0.97 ? ' resistant' : ''}`,
            style: `height:${(f / max) * 100}%`,
            title: `${String(hour).padStart(2, '0')}:00, ${pct(f)}`,
          }),
        ),
      ),
      h(
        'div',
        { class: 'bar-axis', 'aria-hidden': 'true' },
        h('span', {}, '00'),
        h('span', {}, '06'),
        h('span', {}, '12'),
        h('span', {}, '18'),
        h('span', {}, '24'),
      ),
      h(
        'p',
        { class: 'muted small' },
        `Short bars are resistant hours. The marked bar is now. Tonight’s dawn rise makes insulin up to ${pct(v.dawnTonight)} weaker around 05:30.`,
      ),
    );
  }

  // ---------------------------------------------------------------- insulin and sensor

  private insulinCard(m: ModelSettings): HTMLElement {
    let source = m.insulinSource;
    const manual = numberInput('t-manual', m.manualBasal, 0, 10, 'any', 'the patient’s own basal');
    const manualWrap = wrap('t-manual', 'Fixed basal', manual, {
      unit: 'U/h',
      hint: 'Leave empty for the patient’s own basal, which holds it steady.',
    });
    const sync = (): void => {
      manualWrap.hidden = source !== 'manual';
      manual.disabled = source !== 'manual';
    };
    const picker = h(
      'fieldset',
      { class: 'field choice list' },
      h('legend', { class: 'field-label' }, 'Where the patient’s insulin comes from'),
      h(
        'div',
        { class: 'options' },
        ...(
          [
            [
              'loop',
              'The loop',
              'Phantom reads what the loop delivered from Nightscout and gives the patient exactly that. The normal way.',
            ],
            [
              'manual',
              'A fixed basal set here',
              'The loop is ignored. For watching the patient on its own.',
            ],
          ] as const
        ).map(([value, label, hint]) => {
          const input = h('input', {
            type: 'radio',
            name: 't-source',
            value,
            id: `t-source-${value}`,
          });
          input.checked = value === source;
          input.addEventListener('change', () => {
            source = value;
            sync();
          });
          return h(
            'label',
            { for: `t-source-${value}`, class: 'option' },
            input,
            h(
              'span',
              { class: 'option-text' },
              h('span', { class: 'option-label' }, label),
              h('span', { class: 'option-hint' }, hint),
            ),
          );
        }),
      ),
    );
    sync();
    const noise = numberInput('t-noise', m.sensorSd, 0, 40, 'any');
    const form = h(
      'form',
      { class: 'card' },
      h('h3', {}, 'Insulin and sensor'),
      picker,
      manualWrap,
      wrap('t-noise', 'Sensor noise', noise, {
        unit: 'mg/dL',
        hint: 'How much readings jitter around the truth. 7.9 is like a Dexcom G6. 0 is a perfect sensor.',
      }),
      h(
        'div',
        { class: 'form-actions' },
        h('button', { type: 'submit', class: 'primary' }, 'Save'),
      ),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void guarded(() =>
        this.save(
          {
            model: {
              insulinSource: source,
              manualBasal: manual.value.trim() === '' ? null : Number(manual.value),
              sensorSd: Number(noise.value),
            },
          },
          'Saved.',
        ),
      );
    });
    return form;
  }

  // ---------------------------------------------------------------- seed and starting over

  private seedCard(s: Settings): HTMLElement {
    const seed = numberInput('t-seed', s.simulation.seed, 0, 2_147_483_647, 1);
    const form = h(
      'form',
      { class: 'card' },
      h('h3', {}, 'Seed and starting over'),
      wrap('t-seed', 'Random seed', seed, {
        hint: 'All randomness comes from this number. The same seed and the same actions give the same patient, so a run can be repeated. Changing it starts the patient over.',
      }),
      h(
        'div',
        { class: 'form-actions' },
        button(
          'Start the patient over',
          async () => {
            const yes = await confirmDialog({
              title: 'Start the patient over?',
              text: 'The patient goes back to a steady glucose, and Phantom forgets its readings and events. What is already in Nightscout stays there.',
              yes: 'Start over',
              danger: true,
            });
            if (!yes) return;
            await api.reset();
            toast('The patient has started over.');
            await this.load();
            await this.refresh();
          },
          'danger',
        ),
        h('button', { type: 'submit', class: 'primary' }, 'Save seed'),
      ),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const next = Number(seed.value);
      void guarded(async () => {
        if (next === s.simulation.seed) {
          toast('Nothing changed.');
          return;
        }
        const yes = await confirmDialog({
          title: 'Change the seed?',
          text: 'A new seed is a new run of luck: the patient starts over at a steady glucose.',
          yes: 'Change and start over',
        });
        if (yes)
          await this.save(
            { simulation: { seed: next } },
            'Seed saved. The patient has started over.',
          );
      });
    });
    return form;
  }
}
