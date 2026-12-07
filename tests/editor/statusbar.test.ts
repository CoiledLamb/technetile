// The notices button path, with a minimal fake DOM (the suite runs in node).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildArrangement } from '../../src/kernel/index';
import { createStatusbar } from '../../src/ui/statusbar';
import { starters } from './starters';

type L = (e: unknown) => void;
class FakeEl {
  tag: string; className = ''; textContent = ''; hidden = false; type = '';
  children: FakeEl[] = []; listeners: Record<string, L[]> = {};
  classList = { toggle: (_c: string, _on?: boolean) => undefined };
  constructor(tag: string) { this.tag = tag; }
  addEventListener(t: string, f: L) { (this.listeners[t] ??= []).push(f); }
  append(...c: FakeEl[]) { this.children.push(...c); }
  replaceChildren(...c: FakeEl[]) { this.children = c; }
  contains(n: unknown): boolean { return n === this || this.children.some(c => c.contains(n)); }
  fire(t: string, e: unknown = {}) { for (const f of this.listeners[t] ?? []) f(e); }
}
const docListeners: Record<string, L[]> = {};
beforeEach(() => {
  for (const k of Object.keys(docListeners)) delete docListeners[k];
  vi.stubGlobal('document', {
    createElement: (t: string) => new FakeEl(t),
    addEventListener: (t: string, f: L) => { (docListeners[t] ??= []).push(f); },
    removeEventListener: () => undefined,
  });
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const host = new FakeEl('footer');
  const focusCanvas = vi.fn();
  const bar = createStatusbar({ host: host as unknown as HTMLElement, onTool: () => undefined, onGuide: () => undefined, onWarning: () => undefined, focusCanvas });
  const arrangement = buildArrangement(starters[0].geometry);
  bar.setBuilt({ geometry: starters[0].geometry, arrangement, snaps: [], cellSymmetries: [], ms: 3 });
  bar.setNotes(['a note']);
  const noteBtn = host.children.find(c => c.className.includes('sb-notes'))!;
  const panel = host.children.find(c => c.className.includes('sb-panel'))!;
  return { noteBtn, panel, focusCanvas };
}

test('notices button returns focus to the canvas, opening and closing', () => {
  const { noteBtn, panel, focusCanvas } = setup();
  noteBtn.fire('click');
  expect(panel.hidden).toBe(false);
  expect(focusCanvas).toHaveBeenCalledTimes(1);
  noteBtn.fire('click');
  expect(panel.hidden).toBe(true);
  expect(focusCanvas).toHaveBeenCalledTimes(2);
});

test('Esc closes the panel and returns focus; outside click closes it and returns focus', () => {
  const { noteBtn, panel, focusCanvas } = setup();
  noteBtn.fire('click');
  focusCanvas.mockClear();
  for (const f of docListeners.keydown) f({ key: 'Escape' });
  expect(panel.hidden).toBe(true);
  expect(focusCanvas).toHaveBeenCalledTimes(1);
  noteBtn.fire('click');
  focusCanvas.mockClear();
  for (const f of docListeners.pointerdown) f({ target: {} });
  expect(panel.hidden).toBe(true);
  expect(focusCanvas).toHaveBeenCalledTimes(1);
});
