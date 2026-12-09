// The UI kit: the few parts every panel builds from, so the app has one button, one segmented
// control, one slider and one swatch. Panels compose these and add layout only; a panel that wants a
// button of another kind needs Cleo's say-so first (one button style, 2026-12-09). The one named
// exception so far: `k-primary`, filled teal, for export's download.
// Copy rules the kit carries: a control's name and explanation go in its tooltip, not in help text;
// a control with a key shows that key beside it; a slider always shows its value with its unit.

import { icon, type IconName } from './icons';
import './kit.css';

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  if (tag === 'button') (e as HTMLButtonElement).type = 'button';
  return e;
};

export interface ButtonOpts {
  text?: string;
  icon?: IconName;
  /** The tooltip: the control's name and what it does. Also its accessible name when it has no text. */
  tip?: string;
  /** A key that triggers it, shown beside the label and named in the tooltip. */
  key?: string;
  onClick?: () => void;
  cls?: string;
}

/** The one button. Pressed (`aria-pressed`) and open (`aria-expanded`) look the same everywhere. */
export function button(o: ButtonOpts): HTMLButtonElement {
  const b = el('button', o.cls ? `k-btn ${o.cls}` : 'k-btn');
  if (o.icon) b.append(icon(o.icon));
  if (o.text) b.append(el('span', '', o.text));
  if (o.key) b.append(el('kbd', '', o.key));
  if (o.tip) {
    b.title = o.key ? `${o.tip} (${o.key})` : o.tip;
    if (!o.text) b.setAttribute('aria-label', o.tip);
  }
  if (o.onClick) b.addEventListener('click', o.onClick);
  return b;
}

export const press = (b: HTMLElement, on: boolean): void => b.setAttribute('aria-pressed', String(on));

export interface Seg<T> { el: HTMLElement; btns: [T, HTMLButtonElement][]; set(v: T): void }

/** A row of buttons, one pressed: the choice between a few values. `wrap` lets a long row break. */
export function seg<T>(items: [T, ButtonOpts][], on: (v: T) => void, o: { wrap?: boolean; label?: string; same?: (a: T, b: T) => boolean } = {}): Seg<T> {
  const box = el('div', o.wrap ? 'k-seg k-wrap' : 'k-seg');
  if (o.label) { box.setAttribute('role', 'group'); box.setAttribute('aria-label', o.label); }
  const same = o.same ?? ((a: T, b: T) => a === b);
  const btns = items.map(([v, bo]): [T, HTMLButtonElement] => {
    const b = button({ ...bo, onClick: () => on(v) });
    box.append(b);
    return [v, b];
  });
  return { el: box, btns, set: v => { for (const [w, b] of btns) press(b, same(v, w)); } };
}

export interface Slider { el: HTMLElement; input: HTMLInputElement; set(v: number): void }

/** A range with its value beside it, unit included (`fmt`). `input` previews, `change` commits. */
export function slider(o: {
  name: string; min: number; max: number; step: number; fmt?: (v: number) => string;
  onInput?: (v: number) => void; onChange?: (v: number) => void;
}): Slider {
  const box = el('span', 'k-slider'), input = el('input', ''), out = el('output', '');
  input.type = 'range'; input.min = String(o.min); input.max = String(o.max); input.step = String(o.step);
  input.setAttribute('aria-label', o.name); input.title = o.name;
  const fmt = o.fmt ?? ((v: number) => String(Math.round(v * 100) / 100));
  const show = (): void => { out.textContent = fmt(Number(input.value)); };
  input.addEventListener('input', () => { show(); o.onInput?.(Number(input.value)); });
  input.addEventListener('change', () => o.onChange?.(Number(input.value)));
  box.append(input, out);
  return { el: box, input, set: v => { input.value = String(v); show(); } };
}

/** A colour well. `input` previews, `change` commits. */
export function swatch(o: { name: string; onInput?: (hex: string) => void; onChange?: (hex: string) => void }): HTMLInputElement {
  const i = el('input', 'k-swatch');
  i.type = 'color';
  i.setAttribute('aria-label', o.name); i.title = o.name;
  i.addEventListener('input', () => o.onInput?.(i.value));
  i.addEventListener('change', () => o.onChange?.(i.value));
  return i;
}

/** One entry of an editable list: its controls, then a remove button on the same line. */
export function item(kids: HTMLElement[], remove: { tip: string; onClick: () => void }): HTMLElement {
  const r = el('div', 'k-item');
  r.append(...kids, button({ text: '×', tip: remove.tip, onClick: remove.onClick, cls: 'k-x' }));
  return r;
}

/** The button that adds an entry to a list. */
export const add = (what: string, onClick: () => void, tip = `add a ${what}`): HTMLButtonElement =>
  button({ text: `+ ${what}`, tip, onClick, cls: 'k-add' });
