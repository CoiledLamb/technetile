// The presets panel: an "all" tab, one tab per lattice (and a "yours" filter), a name search, a grid of
// thumbnails, one action row.
// Every preset is a slot; built-ins and plains copy on their first edit (the session does that); this file
// only draws and reports. Tabs filter the list and never change the open recipe. The open tab folds the grid
// away and back (memory only). The search keeps the open tab's slots whose name holds the typed text. A thumbnail's name shows under its picture; actions are named only in
// aria-labels and native titles.

import { icon } from './icons';
import { slotName, tabOrder, TABS, type BuiltinSlot, type SlotId, type Tab, type View } from '../editor/slots';
import type { Session } from './session';
import type { SlotStore } from './slotStore';
import type { Thumbs } from './thumbs';

export type PresetAction = 'save' | 'remove' | 'backup' | { rename: string | null } | { load: string };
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
  setTab(t: Tab): void; // another tab unfolds the grid; the current tab keeps the fold; `all` holds every slot, so it stays
}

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

  let tab: View = homeTab(d.session.openId());
  let query = '';
  let yoursOnly = false;
  let folded = false;
  let renaming: HTMLInputElement | null = null;
  let armedFor: SlotId | null = null;

  const tabBtns = (['all', ...TABS] as View[]).map(t => {
    const b = mk('button', 'tab');
    b.append(icon(t === 'all' ? 'all' : `lat-${t}`));
    b.setAttribute('aria-label', t);
    b.title = t;
    b.addEventListener('click', () => {
      if (t === tab) folded = !folded; else { tab = t; folded = false; grid.scrollTop = 0; }
      render();
      d.focusCanvas();
    });
    return [t, b] as const;
  });
  const yoursBtn = named(mk('button', 'yours'), 'yours', '');
  yoursBtn.append(icon('yours'));
  yoursBtn.addEventListener('click', () => { yoursOnly = !yoursOnly; render(); d.focusCanvas(); });
  const tabRow = mk('div', 'tabs');
  tabRow.append(...tabBtns.map(([, b]) => b), yoursBtn);

  const find = mk('label', 'find');
  const search = mk('input', '');
  search.type = 'search';
  search.setAttribute('aria-label', 'search presets');
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); grid.scrollTop = 0; render(); });
  search.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (search.value === '') { d.focusCanvas(); return; }
    search.value = ''; query = ''; grid.scrollTop = 0; render();
  });
  find.append(icon('search'), search);

  const grid = mk('div', 'grid');

  const saveBtn = named(mk('button', 'act'), 'save as new', '');
  const renameBtn = named(mk('button', 'act'), 'rename', '');
  const deleteBtn = named(mk('button', 'act'), 'delete', '');
  const backupBtn = named(mk('button', 'act file'), 'back up presets', '');
  const loadBtn = named(mk('button', 'act'), 'load presets', '');
  saveBtn.append(icon('save-new')); renameBtn.append(icon('rename')); deleteBtn.append(icon('delete'));
  backupBtn.append(icon('backup')); loadBtn.append(icon('load'));
  const actions = mk('div', 'acts');
  const row = [saveBtn, renameBtn, deleteBtn, backupBtn, loadBtn];
  actions.append(...row);

  backupBtn.addEventListener('click', () => { d.onAction('backup'); d.focusCanvas(); });
  const picker = mk('input', 'picker');
  picker.type = 'file';
  picker.accept = '.json,application/json';
  picker.hidden = true;
  picker.addEventListener('change', () => {
    const f = picker.files?.[0];
    picker.value = ''; // the same file again is a new choice
    if (!f) return;
    f.text().then(text => d.onAction({ load: text }), () => d.onAction({ load: '' }));
  });
  loadBtn.addEventListener('click', () => { picker.click(); d.focusCanvas(); });

  const disarm = (): void => { armedFor = null; deleteBtn.setAttribute('aria-pressed', 'false'); };
  saveBtn.addEventListener('click', () => { d.onAction('save'); d.focusCanvas(); });
  deleteBtn.addEventListener('click', () => {
    const id = d.session.openId();
    if (armedFor !== id) { armedFor = id; deleteBtn.setAttribute('aria-pressed', 'true'); return; }
    disarm();
    d.onAction('remove');
    d.focusCanvas();
  });
  // A touch release fires pointerleave right after pointerup: only a mouse leaving disarms.
  deleteBtn.addEventListener('pointerleave', e => { if ((e as PointerEvent).pointerType === 'mouse') disarm(); });
  deleteBtn.addEventListener('blur', disarm);

  const closeRename = (): void => {
    if (!renaming) return;
    renaming = null;
    actions.replaceChildren(...row);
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
    const keep = (): void => {
      const v = input.value.trim();
      closeRename();
      d.onAction({ rename: v === '' ? null : v });
    };
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return; // Enter confirms an IME candidate (Safari: keyCode 229), not the name
        keep();
        d.focusCanvas();
      } else if (e.key === 'Escape') {
        closeRename();
        d.focusCanvas();
      }
    });
    input.addEventListener('blur', () => { if (renaming === input) keep(); });
    renaming = input;
    actions.replaceChildren(input);
    input.focus();
  });

  function nameOf(id: SlotId): string {
    const slot = ownOf(id) ?? d.builtins.find(b => b.id === id);
    return slot ? slotName(slot) : id;
  }

  /** One thumbnail button; the picture arrives from the cache or the worker. */
  function thumbButton(id: SlotId, open: SlotId): HTMLButtonElement {
    const own = ownOf(id);
    const name = nameOf(id);
    const b = named(mk('button', 'thumb'), name, '');
    b.setAttribute('aria-pressed', String(id === open));
    if (own || d.store.edited(id)) b.className = 'thumb edited';
    b.addEventListener('click', () => { d.onOpen(id); d.focusCanvas(); });
    const pic = mk('span', 'pic'), label = mk('span', 'name', name);
    label.setAttribute('aria-hidden', 'true'); // the button already carries the name
    b.append(pic, label);
    const err = d.store.broken(id);
    if (err !== null) { b.title = err; return b; }
    const recipe = id === open ? d.session.history().present() : d.store.recipe(id);
    if (recipe === null) return b; // a ghost: no recipe, no error; the frame stays empty and can be deleted
    d.thumbs.get(recipe, t => {
      if ('svg' in t) pic.innerHTML = t.svg; else b.title = t.error;
    });
    return b;
  }

  function render(): void {
    const open = d.session.openId();
    for (const [t, b] of tabBtns) b.setAttribute('aria-pressed', String(t === tab));
    yoursBtn.setAttribute('aria-pressed', String(yoursOnly));
    d.host.classList.toggle('folded', folded);
    const keep = grid.scrollTop;
    const ids = tabOrder(tab, d.builtins, d.store.index(), d.store.yours(), yoursOnly).filter(id => query === '' || nameOf(id).toLowerCase().includes(query));
    grid.replaceChildren(...ids.map(id => thumbButton(id, open)));
    grid.scrollTop = keep;
    const own = ownOf(open) !== undefined;
    renameBtn.hidden = !own;
    deleteBtn.hidden = !own;
    if (armedFor !== open) disarm();
    if (renaming && !own) closeRename();
  }

  d.host.replaceChildren(tabRow, find, grid, actions, picker);
  d.store.onExternalChange(render);
  render();
  return { sync: render, setTab(t) { if (t !== tab && tab !== 'all') { tab = t; folded = false; } render(); } };
}
