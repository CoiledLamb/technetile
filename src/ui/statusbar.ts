// The tool bar under the canvas, its buttons grouped by kind (draw, edit, guide, symmetry mode, undo
// and redo, fit), then the status readout on the right (symmetry label, ⚠N, notice count and panel,
// build time). The 3D channel buttons go to their own host, the stage head over the 3D view.
// The text comes from editor/status.ts; this file only draws and listens. Every button hands focus
// back to the canvas, so its keys keep working.

import { CHANNELS, type Channel } from '../editor/channels';
import { noticeList, nextWarning, symmetryLabel, warnings, type SymMode, type Warning } from '../editor/status';
import type { Built } from '../editor/kernelClient';
import type { Tool } from '../editor/tools/draw';
import { icon, type IconName } from './icons';
import { isMac } from './platform';

export interface StatusbarDeps {
  host: HTMLElement;
  mapsHost: HTMLElement;           // the channel buttons' place, over the 3D view
  onTool(t: Tool): void;           // same path as the keys
  onGuide(): void;
  onHideGuides(): void;            // show or hide guides, as H does
  onTidyGuides(): void;            // delete the guides nothing hangs on
  onSym(): void;                   // cycle the mode, as M does
  onUndo(): void;
  onRedo(): void;
  onFit(): void;
  onChannel(c: Channel): void;     // which map the 3D floor shows
  onWarning(w: Warning, built: Built): void; // select and centre
  focusCanvas(): void;             // focus returns here after a click
}
export interface Statusbar {
  setTool(tool: Tool, guide: boolean): void;
  setGuidesHidden(hidden: boolean): void;
  setChannel(c: Channel): void;
  setSymMode(m: SymMode): void;
  setBuilt(b: Built | null): void;
  setFailure(f: { code: string; message: string } | null): void;
  setNotes(notes: string[]): void;
  /** Dims undo or redo (aria-disabled and class `off`) when there is nothing to step; the buttons stay clickable. */
  setHistory(canUndo: boolean, canRedo: boolean): void;
  dispose(): void;
}

const DRAW: [Tool, string][] = [['segment', 'S'], ['line', 'L'], ['circle', 'C'], ['arc', 'A']];
const EDIT: [Tool, string][] = [['erase', 'E'], ['select', 'V'], ['paint', 'P']];
const MODE: Record<SymMode, string> = { none: 'off', mirror: 'mirror', rotate: 'rotate', full: 'full' };

export function createStatusbar(d: StatusbarDeps): Statusbar {
  let built: Built | null = null;
  let failure: { code: string; message: string } | null = null;
  let notes: string[] = [];
  let mode: SymMode = 'none';
  let warns: Warning[] = [];
  let lastCls: number | undefined;
  let open = false;

  const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    if (tag === 'button') (e as HTMLButtonElement).type = 'button';
    return e;
  };
  const kbd = (key: string): HTMLElement => mk('kbd', '', key);
  /** A bar button: `act`, then focus back to the canvas. */
  const btn = (cls: string, label: string, key: string | null, act: () => void): HTMLButtonElement => {
    const b = mk('button', cls, label);
    if (key) b.append(kbd(key));
    b.addEventListener('click', () => { act(); d.focusCanvas(); });
    return b;
  };
  /** A bar button showing an icon: the name is its accessible label, not visible text. Its hover
   *  title is the name and shortcut (`hint`, for shortcuts the button does not show as a key). */
  const iconBtn = (cls: string, name: IconName, key: string | null, act: () => void, hint = key): HTMLButtonElement => {
    const b = mk('button', cls);
    b.setAttribute('aria-label', name);
    b.title = hint ? `${name} (${hint})` : name;
    b.append(icon(name));
    if (key) b.append(kbd(key));
    b.addEventListener('click', () => { act(); d.focusCanvas(); });
    return b;
  };
  const press = (b: HTMLElement, on: boolean): void => b.setAttribute('aria-pressed', String(on));

  /** A group of buttons; `ed` groups edit the recipe and hide while the canvas is view-only. */
  const grp = (cls: string, ...kids: HTMLElement[]): HTMLElement => { const g = mk('div', cls); g.append(...kids); return g; };
  const toolBtns = new Map<Tool, HTMLButtonElement>();
  const toolGroup = (list: [Tool, string][]): HTMLElement => grp('grpb ed', ...list.map(([t, key]) => {
    const b = iconBtn('', t as IconName, key, () => d.onTool(t));
    toolBtns.set(t, b);
    return b;
  }));

  const guideBtn = iconBtn('', 'guide', 'G', () => d.onGuide());
  const hideBtn = iconBtn('', 'guides-hide', 'H', () => d.onHideGuides());
  hideBtn.setAttribute('aria-label', 'hide guides');
  hideBtn.title = 'hide guides (H)';
  const tidyBtn = iconBtn('', 'guides-tidy', null, () => d.onTidyGuides());
  tidyBtn.setAttribute('aria-label', 'delete unused guides');
  tidyBtn.title = 'delete unused guides';
  const symBtn = btn('', '', null, () => d.onSym());
  let shownMode: SymMode | null = null;

  const undoBtn = iconBtn('', 'undo', null, () => d.onUndo(), isMac ? '⌘Z' : 'Ctrl+Z');
  const redoBtn = iconBtn('', 'redo', null, () => d.onRedo(), isMac ? '⇧⌘Z' : 'Ctrl+Y');
  const groups = [toolGroup(DRAW), toolGroup(EDIT), grp('grpb ed', guideBtn, hideBtn, tidyBtn), grp('grpb ed', symBtn),
    grp('grpb ed', undoBtn, redoBtn), grp('grpb', iconBtn('', 'fit', 'F', () => d.onFit()))];
  const dim = (b: HTMLElement, can: boolean): void => { b.setAttribute('aria-disabled', String(!can)); b.classList.toggle('off', !can); };

  const maps = mk('div', 'grpb maps');
  const chanBtns = new Map<Channel, HTMLButtonElement>();
  for (const { ch, label, key, name } of CHANNELS) {
    const b = mk('button', '', label);
    b.append(kbd(key));
    b.setAttribute('aria-label', name);
    b.title = `${name} (${key})`;
    b.addEventListener('click', () => { d.onChannel(ch); d.focusCanvas(); });
    chanBtns.set(ch, b);
    maps.append(b);
  }
  const setChannel = (c: Channel): void => { for (const [ch, b] of chanBtns) press(b, ch === c); };
  setChannel('lit');

  const sym = mk('b', 'sb-sym');
  sym.title = 'symmetry: C rotations only, D with mirrors, number = rotation order';
  const warnBtn = mk('button', 'sb-warn');
  warnBtn.addEventListener('click', () => {
    const w = nextWarning(warns, lastCls);
    if (!w || !built) return;
    lastCls = w.cls;
    d.onWarning(w, built);
    d.focusCanvas();
  });
  const noteBtn = mk('button', 'sb-notes');
  const ms = mk('span', 'sb-ms');
  ms.title = 'how long the last build took';
  const read = mk('div', 'read');
  read.append(sym, warnBtn, noteBtn, ms);
  const panel = mk('div', 'sb-panel');
  panel.hidden = true;
  d.host.replaceChildren(...groups, read, panel);
  d.mapsHost.replaceChildren(maps);

  const closePanel = (): void => { open = false; panel.hidden = true; };
  noteBtn.addEventListener('click', () => {
    open = !open;
    panel.hidden = !open;
    if (open) renderPanel();
    d.focusCanvas();
  });
  const onDown = (e: PointerEvent): void => {
    if (open && !panel.contains(e.target as Node) && !noteBtn.contains(e.target as Node)) { closePanel(); d.focusCanvas(); }
  };
  const onKey = (e: KeyboardEvent): void => { if (open && e.key === 'Escape') { closePanel(); d.focusCanvas(); } };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onKey, true);

  function renderPanel(): void {
    const lines = noticeList(built, failure, notes);
    panel.replaceChildren(...lines.map(l => mk('div', 'sb-line', l)));
    if (lines.length === 0) closePanel();
  }

  function render(): void {
    warns = built ? warnings(built.arrangement) : [];
    sym.textContent = built ? symmetryLabel(built.arrangement.classified) : '';
    warnBtn.textContent = `⚠${warns.length}`;
    warnBtn.hidden = warns.length === 0;
    const n = noticeList(built, failure, notes).length;
    noteBtn.textContent = `≡${n}`;
    noteBtn.hidden = n === 0;
    noteBtn.classList.toggle('on', failure !== null);
    ms.textContent = built ? `${Math.round(built.ms)} ms` : '';
    if (mode !== shownMode) {
      shownMode = mode;
      symBtn.setAttribute('aria-label', MODE[mode]);
      symBtn.title = `symmetry: ${MODE[mode]} (M)`;
      symBtn.replaceChildren(icon(`sym-${mode}`), kbd('M'));
    }
    press(symBtn, mode !== 'none');
    if (open) renderPanel();
  }
  render();

  return {
    setTool(tool, guide) {
      for (const [t, b] of toolBtns) press(b, t === tool);
      press(guideBtn, guide);
    },
    setGuidesHidden(h) { press(hideBtn, h); },
    setChannel,
    setSymMode(m) { mode = m; render(); },
    setBuilt(b) { built = b; render(); },
    setFailure(f) { failure = f; render(); },
    setNotes(n) { notes = n; render(); },
    setHistory(canUndo, canRedo) { dim(undoBtn, canUndo); dim(redoBtn, canRedo); },
    dispose() { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); },
  };
}
