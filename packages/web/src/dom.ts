/** Small DOM and formatting helpers shared by every panel. */
import { AuthNeeded, call } from './api';

export function $(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (e === null) throw new Error(`#${id} missing`);
  return e;
}

type Child = Node | string | null | undefined | false;

/** Makes an element. `class`, `for` and other attributes go in `attrs`; falsy children are skipped. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c);
  }
  return e;
}

/** Replaces an element's children; falsy ones are skipped, as in `h`. */
export function fill(target: HTMLElement, ...children: Child[]): void {
  target.replaceChildren(
    ...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false),
  );
}

/** A button that runs `fn` through `guarded`, so errors become a toast. */
export function button(
  text: string,
  fn: () => Promise<unknown> | unknown,
  cls = '',
): HTMLButtonElement {
  const b = h('button', { type: 'button', class: cls }, text);
  b.addEventListener('click', () => void guarded(async () => void (await fn())));
  return b;
}

// ---------------------------------------------------------------- numbers and times

/** At most `digits` decimals, no float noise (0.6000000000000001) and no trailing zeros. */
export function num(v: number, digits = 2): string {
  const f = 10 ** digits;
  return String(Math.round(v * f) / f);
}

export function mgdl(v: number): string {
  return `${Math.round(v)} mg/dL`;
}

/** A multiplier as a percentage of normal: 0.92 → "92 %". */
export function pct(factor: number): string {
  return `${Math.round(factor * 100)} %`;
}

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Clock time, with the day when it is not today. */
export function when(ms: number): string {
  const d = new Date(ms);
  if (d.toDateString() === new Date().toDateString()) return clock(ms);
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${clock(ms)}`;
}

/** A length in minutes as "45 min", "2 h", "2 h 45 min", "3 days". */
export function duration(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) {
    const hrs = Math.floor(m / 60);
    const rest = m % 60;
    return rest === 0 ? `${hrs} h` : `${hrs} h ${rest} min`;
  }
  const days = m / 1440;
  return `${num(days, 1)} days`;
}

/** How long ago, in plain words. */
export function ago(ms: number, now = Date.now()): string {
  const minutes = Math.round((now - ms) / 60_000);
  if (minutes < 1) return 'just now';
  return `${duration(minutes)} ago`;
}

// ---------------------------------------------------------------- feedback

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string, isError = false): void {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('error', isError);
  // A popover sits in the top layer, so it shows above an open dialog too. Showing it again
  // puts it above a dialog opened since.
  if (t.matches(':popover-open')) t.hidePopover();
  t.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidePopover(), isError ? 8000 : 4000);
}

/** Runs something that talks to the server: asks for the password when needed, else shows the error. */
/** Thrown when the person says no to a confirmation: nothing is shown, and a form stays open. */
export class Declined extends Error {}

export async function guarded(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof Declined) return;
    if (e instanceof AuthNeeded) {
      askPassword();
      return;
    }
    toast(e instanceof Error ? e.message : String(e), true);
  }
}

/** Shows the password dialog; after a good password the page starts again. */
export function askPassword(): void {
  const dialog = document.getElementById('login') as HTMLDialogElement | null;
  const form = document.getElementById('login-form') as HTMLFormElement | null;
  if (dialog === null || form === null || dialog.open) return;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    const password = (form.elements.namedItem('password') as HTMLInputElement).value;
    void call('POST', '/api/login', { password })
      .then(() => location.reload())
      .catch(() => {
        const err = document.getElementById('login-error');
        if (err !== null) err.textContent = 'Wrong password.';
      });
  };
  dialog.showModal();
}

/** A yes/no question in a dialog; resolves true on yes. */
export function confirmDialog(opts: {
  title: string;
  text: string;
  yes: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const yes = h(
      'button',
      { type: 'submit', value: 'yes', class: opts.danger === true ? 'danger solid' : 'primary' },
      opts.yes,
    );
    const dialog = h(
      'dialog',
      { class: 'sheet small' },
      h(
        'form',
        { method: 'dialog' },
        h('h2', {}, opts.title),
        h('p', {}, opts.text),
        h(
          'div',
          { class: 'sheet-actions' },
          h('button', { type: 'submit', value: 'no' }, 'Cancel'),
          yes,
        ),
      ),
    );
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'yes');
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
