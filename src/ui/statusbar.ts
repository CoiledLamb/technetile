// The status footer: tool keys, guide and symmetry-mode state, symmetry label, ⚠N, notice count and
// panel, build time. The text comes from editor/status.ts; this file only draws and listens.

import { noticeList, nextWarning, symmetryLabel, warnings, type SymMode, type Warning } from '../editor/status';
import type { Built } from '../editor/kernelClient';
import type { Tool } from '../editor/tools/draw';

export interface StatusbarDeps {
  host: HTMLElement;
  onTool(t: Tool): void;           // same path as the keys
  onGuide(): void;
  onWarning(w: Warning, built: Built): void; // select and centre
  focusCanvas(): void;             // focus returns here after a click
}
export interface Statusbar {
  setTool(tool: Tool, guide: boolean): void;
  setSymMode(m: SymMode): void;
  setBuilt(b: Built | null): void;
  setFailure(f: { code: string; message: string } | null): void;
  setNotes(notes: string[]): void;
  dispose(): void;
}

const TOOLS: [Tool, string][] = [['segment', 'S'], ['line', 'L'], ['circle', 'C'], ['arc', 'A'], ['erase', 'E'], ['select', 'V']];
const MODE: Record<SymMode, string> = { none: 'off', mirror: 'mirror', full: 'full' };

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

  const tools = mk('span', 'tools');
  const toolBtns = new Map<Tool, HTMLButtonElement>();
  for (const [t, key] of TOOLS) {
    const b = mk('button', 'sb-btn', key);
    b.addEventListener('click', () => { d.onTool(t); d.focusCanvas(); });
    toolBtns.set(t, b);
    tools.append(b);
  }
  const guideBtn = mk('button', 'sb-btn', 'G');
  guideBtn.addEventListener('click', () => { d.onGuide(); d.focusCanvas(); });
  tools.append(guideBtn);
  const modeEl = mk('span', 'sb-mode');
  tools.append(modeEl);
  const sym = mk('span', 'sb-sym');
  const warnBtn = mk('button', 'sb-btn sb-warn');
  warnBtn.addEventListener('click', () => {
    const w = nextWarning(warns, lastCls);
    if (!w || !built) return;
    lastCls = w.cls;
    d.onWarning(w, built);
    d.focusCanvas();
  });
  const noteBtn = mk('button', 'sb-btn sb-notes');
  const panel = mk('div', 'sb-panel');
  panel.hidden = true;
  const ms = mk('span', 'sb-ms');
  const spacer = mk('span', 'sb-fill');
  d.host.replaceChildren(tools, sym, spacer, warnBtn, noteBtn, ms, panel);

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
    modeEl.textContent = `M ${MODE[mode]}`;
    if (open) renderPanel();
  }
  render();

  return {
    setTool(tool, guide) {
      for (const [t, b] of toolBtns) b.classList.toggle('on', t === tool);
      guideBtn.classList.toggle('on', guide);
    },
    setSymMode(m) { mode = m; render(); },
    setBuilt(b) { built = b; render(); },
    setFailure(f) { failure = f; render(); },
    setNotes(n) { notes = n; render(); },
    dispose() { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); },
  };
}
