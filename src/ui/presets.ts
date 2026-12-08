// The presets panel: one tab per lattice (and a "yours" filter), a grid of thumbnails, one action row.
// Every preset is a slot edited in place; this file only draws and reports. Tabs filter the list and
// never change the open recipe. The open tab folds the grid away and back (memory only). Labels are
// placeholders until icons come; names are only aria-labels and native titles.

import { slotName, tabOrder, type BuiltinSlot, type SlotId, type Tab } from '../editor/slots';
import type { Session } from './session';
import type { SlotStore } from './slotStore';
import type { Thumbs } from './thumbs';

export type PresetAction = 'save' | 'reset' | 'remove' | { rename: string | null };
export interface PresetsDeps {
  host: HTMLElement;
  store: SlotStore;
  session: Session;
  thumbs: Thumbs;
  builtins: BuiltinSlot[];
  onOpen(id: SlotId): void;
  onAction(a: PresetAction): void;
  focusCanvas(): void; // focus returns here after a button click
}
export interface Presets {
  sync(): void;       // the slots, the open slot or the stored recipes changed: redraw (the tab stays)
  setTab(t: Tab): void; // another tab unfolds the grid; the current tab keeps the fold
}

const TABS: [Tab, string][] = [['square', '□'], ['triangle', '△'], ['hexagon', '⬡']];

export function createPresets(d: PresetsDeps): Presets {
  const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    if (tag === 'button') (e as HTMLButtonElement).type = 'button';
    return e;
  };
  const named = (b: HTMLButtonElement, name: string, text: string): HTMLButtonElement => {
    b.setAttribute('aria-label', name);
    b.title = name;
    b.textContent = text;
    return b;
  };

  const ownOf = (id: SlotId) => d.store.index().own.find(o => o.id === id);
  const homeTab = (id: SlotId): Tab => d.builtins.find(b => b.id === id)?.tab ?? ownOf(id)?.tab ?? 'square';

  let tab: Tab = homeTab(d.session.openId());
  let yoursOnly = false;
  let folded = false;
  let renaming: HTMLInputElement | null = null;
  let armedFor: SlotId | null = null;

  const tabBtns = TABS.map(([t, glyph]) => {
    const b = mk('button', 'tab', glyph);
    b.addEventListener('click', () => {
      if (t === tab) folded = !folded; else { tab = t; folded = false; }
      render();
      d.focusCanvas();
    });
    return [t, b] as const;
  });
  const yoursBtn = named(mk('button', 'yours'), 'yours', '★');
  yoursBtn.addEventListener('click', () => { yoursOnly = !yoursOnly; render(); d.focusCanvas(); });
  const tabRow = mk('div', 'tabs');
  tabRow.append(...tabBtns.map(([, b]) => b), yoursBtn);

  const grid = mk('div', 'grid');

  const saveBtn = named(mk('button', 'act'), 'save as new', '+');
  const renameBtn = named(mk('button', 'act'), 'rename', 'Aa');
  const resetBtn = named(mk('button', 'act'), 'reset', '↺');
  const deleteBtn = named(mk('button', 'act'), 'delete', '×');
  const actions = mk('div', 'acts');
  actions.append(saveBtn, renameBtn, resetBtn, deleteBtn);

  const disarm = (): void => { armedFor = null; deleteBtn.setAttribute('aria-pressed', 'false'); };
  saveBtn.addEventListener('click', () => { d.onAction('save'); d.focusCanvas(); });
  resetBtn.addEventListener('click', () => { d.onAction('reset'); d.focusCanvas(); });
  deleteBtn.addEventListener('click', () => {
    const id = d.session.openId();
    if (armedFor !== id) { armedFor = id; deleteBtn.setAttribute('aria-pressed', 'true'); return; }
    disarm();
    d.onAction('remove');
    d.focusCanvas();
  });
  deleteBtn.addEventListener('pointerleave', disarm);
  deleteBtn.addEventListener('blur', disarm);

  const closeRename = (): void => {
    if (!renaming) return;
    renaming = null;
    actions.replaceChildren(saveBtn, renameBtn, resetBtn, deleteBtn);
  };
  renameBtn.addEventListener('click', () => {
    if (renaming) return;
    const id = d.session.openId();
    const own = ownOf(id);
    if (!own) return;
    const input = mk('input', 'name');
    input.type = 'text';
    input.setAttribute('aria-label', 'name');
    input.value = slotName(own);
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const v = input.value.trim();
        closeRename();
        d.onAction({ rename: v === '' ? null : v });
        d.focusCanvas();
      } else if (e.key === 'Escape') {
        closeRename();
        d.focusCanvas();
      }
    });
    input.addEventListener('blur', () => { if (renaming === input) closeRename(); });
    renaming = input;
    actions.replaceChildren(input);
    input.focus();
  });

  /** One thumbnail button; the picture arrives from the cache or the worker. */
  function thumbButton(id: SlotId, open: SlotId): HTMLButtonElement {
    const own = ownOf(id);
    const slot = own ?? d.builtins.find(b => b.id === id);
    const name = slot ? slotName(slot) : id;
    const b = named(mk('button', 'thumb'), name, '');
    b.setAttribute('aria-pressed', String(id === open));
    if (own || d.store.edited(id)) b.className = 'thumb edited';
    b.addEventListener('click', () => { d.onOpen(id); d.focusCanvas(); });
    const err = d.store.broken(id);
    if (err !== null) { b.title = err; return b; }
    const recipe = id === open ? d.session.history().present() : d.store.recipe(id);
    if (recipe === null) return b; // a ghost: no recipe, no error; the frame stays empty and can be deleted
    d.thumbs.get(recipe, t => {
      if ('svg' in t) b.innerHTML = t.svg; else b.title = t.error;
    });
    return b;
  }

  function render(): void {
    const open = d.session.openId();
    for (const [t, b] of tabBtns) b.setAttribute('aria-pressed', String(t === tab));
    yoursBtn.setAttribute('aria-pressed', String(yoursOnly));
    d.host.classList.toggle('folded', folded);
    const keep = grid.scrollTop;
    const ids = tabOrder(tab, d.builtins, d.store.index(), d.store.yours(), yoursOnly);
    grid.replaceChildren(...ids.map(id => thumbButton(id, open)));
    grid.scrollTop = keep;
    const own = ownOf(open) !== undefined;
    renameBtn.hidden = !own;
    deleteBtn.hidden = !own;
    resetBtn.hidden = own;
    if (armedFor !== open) disarm();
    if (renaming && !own) closeRename();
  }

  d.host.replaceChildren(tabRow, grid, actions);
  d.store.onExternalChange(render);
  render();
  return { sync: render, setTab(t) { if (t !== tab) { tab = t; folded = false; } render(); } };
}
