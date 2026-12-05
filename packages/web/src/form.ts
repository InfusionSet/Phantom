/**
 * One dialog for every "do something" form: a title, a plain explanation, a few fields with
 * sensible values already in them, a line that says in numbers what the values will do, and a
 * line that says what the loop gets to know.
 */
import { guarded, h } from './dom';

export type Values = Record<string, number | string | undefined>;

interface Base {
  name: string;
  label: string;
  hint?: string;
  /** Shown only while this is true; a hidden field has no value. */
  showIf?: (v: Values) => boolean;
}

export interface NumberField extends Base {
  type: 'number';
  unit?: string;
  min: number;
  max: number;
  step?: number;
  value?: number;
  /** May be left empty; `placeholder` says what happens then. */
  optional?: boolean;
  placeholder?: string;
}

export interface ChoiceField extends Base {
  type: 'choice';
  /** segmented: a row of buttons; list: one per line with a hint each; select: a dropdown. */
  style: 'segmented' | 'list' | 'select';
  options: { value: string; label: string; hint?: string }[];
  value: string;
}

/** Buttons that fill in other fields. */
export interface PresetField {
  type: 'presets';
  label: string;
  presets: { label: string; set: Values }[];
}

export type Field = NumberField | ChoiceField | PresetField;

export type Tone = 'secret' | 'told' | 'loop';

export interface FormSpec {
  title: string;
  intro?: string;
  fields: Field[];
  /** What these values will do, in numbers. */
  describe?: (v: Values) => string;
  /** What the loop gets to know. */
  loop?: (v: Values) => { tone: Tone; text: string };
  submit: string | ((v: Values) => string);
  onSubmit: (v: Values) => Promise<void>;
}

let serial = 0;

export function openForm(spec: FormSpec): void {
  const uid = `f${++serial}`;
  const form = h('form', { class: 'sheet-form', novalidate: '' });
  const wrappers = new Map<string, HTMLElement>();

  const control = (name: string): RadioNodeList | HTMLInputElement | HTMLSelectElement | null =>
    form.elements.namedItem(name) as RadioNodeList | HTMLInputElement | HTMLSelectElement | null;

  /** The values as they stand, ignoring what is hidden. */
  const read = (): Values => {
    const v: Values = {};
    for (const f of spec.fields) {
      if (f.type === 'presets') continue;
      const c = control(f.name);
      if (c === null) continue;
      const raw = c.value.trim();
      if (f.type === 'number') v[f.name] = raw === '' ? undefined : Number(raw);
      else v[f.name] = raw;
    }
    // A hidden field has no value, whatever is typed in it.
    for (const f of spec.fields) {
      if (f.type !== 'presets' && f.showIf !== undefined && !f.showIf(v)) v[f.name] = undefined;
    }
    return v;
  };

  const set = (name: string, value: number | string | undefined): void => {
    const c = control(name);
    if (c === null) return;
    c.value = value === undefined ? '' : String(value);
  };

  const describeEl = h('p', { class: 'sheet-describe', 'aria-live': 'polite' });
  const loopEl = h('p', { class: 'loop-line' });
  const submit = h('button', { type: 'submit', class: 'primary' });

  const sync = (): void => {
    const v = read();
    for (const f of spec.fields) {
      if (f.type === 'presets' || f.showIf === undefined) continue;
      const w = wrappers.get(f.name);
      if (w === undefined) continue;
      const show = f.showIf(v);
      w.hidden = !show;
      for (const input of w.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))
        input.disabled = !show;
    }
    const text = spec.describe?.(v) ?? '';
    describeEl.textContent = text;
    describeEl.hidden = text === '';
    const loop = spec.loop?.(v);
    loopEl.hidden = loop === undefined;
    if (loop !== undefined) {
      loopEl.className = `loop-line ${loop.tone}`;
      loopEl.textContent = loop.text;
    }
    submit.textContent = typeof spec.submit === 'string' ? spec.submit : spec.submit(v);
  };

  for (const f of spec.fields) {
    if (f.type === 'presets') {
      form.append(
        h(
          'div',
          { class: 'field' },
          h('span', { class: 'field-label' }, f.label),
          h(
            'div',
            { class: 'chips' },
            ...f.presets.map((p) => {
              const b = h('button', { type: 'button', class: 'chip-btn' }, p.label);
              b.addEventListener('click', () => {
                for (const [k, val] of Object.entries(p.set)) set(k, val);
                sync();
              });
              return b;
            }),
          ),
        ),
      );
      continue;
    }
    const id = `${uid}-${f.name}`;
    const hint = f.hint !== undefined ? h('p', { class: 'hint', id: `${id}-hint` }, f.hint) : null;
    const described: Record<string, string> = hint !== null ? { 'aria-describedby': hint.id } : {};
    let wrap: HTMLElement;
    if (f.type === 'number') {
      const attrs: Record<string, string> = {
        id,
        name: f.name,
        type: 'number',
        inputmode: 'decimal',
        min: String(f.min),
        max: String(f.max),
        step: String(f.step ?? 'any'),
        ...described,
      };
      if (f.value !== undefined) attrs['value'] = String(f.value);
      if (f.optional === true) attrs['placeholder'] = f.placeholder ?? 'random';
      else attrs['required'] = '';
      wrap = h(
        'div',
        { class: 'field' },
        h('label', { for: id, class: 'field-label' }, f.label),
        h(
          'div',
          { class: 'with-unit' },
          h('input', attrs),
          f.unit !== undefined ? h('span', { class: 'unit' }, f.unit) : null,
        ),
        hint,
      );
    } else if (f.style === 'select') {
      const select = h('select', { id, name: f.name, ...described });
      for (const o of f.options) {
        const opt = h('option', { value: o.value }, o.label);
        if (o.value === f.value) opt.selected = true;
        select.append(opt);
      }
      wrap = h(
        'div',
        { class: 'field' },
        h('label', { for: id, class: 'field-label' }, f.label),
        select,
        hint,
      );
    } else {
      // Radio buttons, drawn as a row of segments or as a list with a hint on each.
      wrap = h(
        'fieldset',
        { class: `field choice ${f.style}`, ...described },
        h('legend', { class: 'field-label' }, f.label),
        h(
          'div',
          { class: 'options' },
          ...f.options.map((o, i) => {
            const input = h('input', {
              type: 'radio',
              name: f.name,
              value: o.value,
              id: `${id}-${i}`,
            });
            if (o.value === f.value) input.checked = true;
            return h(
              'label',
              { for: `${id}-${i}`, class: 'option' },
              input,
              h(
                'span',
                { class: 'option-text' },
                h('span', { class: 'option-label' }, o.label),
                o.hint !== undefined && f.style === 'list'
                  ? h('span', { class: 'option-hint' }, o.hint)
                  : null,
              ),
            );
          }),
        ),
        hint,
      );
    }
    wrappers.set(f.name, wrap);
    form.append(wrap);
  }

  const cancel = h('button', { type: 'button' }, 'Cancel');
  form.append(describeEl, loopEl, h('div', { class: 'sheet-actions' }, cancel, submit));

  const dialog = h(
    'dialog',
    { class: 'sheet', 'aria-labelledby': `${uid}-title` },
    h('h2', { id: `${uid}-title` }, spec.title),
    spec.intro !== undefined ? h('p', { class: 'sheet-intro' }, spec.intro) : null,
    form,
  );

  form.addEventListener('input', sync);
  form.addEventListener('change', sync);
  cancel.addEventListener('click', () => dialog.close());
  // A click on the dimmed page behind closes it, like Escape.
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove());
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    let done = false;
    void guarded(async () => {
      await spec.onSubmit(read());
      done = true;
    }).then(() => {
      if (done) dialog.close();
      else submit.disabled = false;
    });
  });

  document.body.append(dialog);
  sync();
  dialog.showModal();
}
