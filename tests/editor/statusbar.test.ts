// The tool bar's buttons and the notices button path, with a minimal fake DOM (the suite runs in node).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildArrangement } from '../../src/kernel/index';
import { createStatusbar } from '../../src/ui/statusbar';
import { starters } from './starters';

vi.mock('../../src/ui/platform', () => ({ isMac: false })); // the hover titles name Ctrl, whatever runs the tests

type L = (e: unknown) => void;
class FakeEl {
  tag: string; className = ''; textContent = ''; innerHTML = ''; title = ''; hidden = false; type = '';
  children: FakeEl[] = []; listeners: Record<string, L[]> = {}; attrs: Record<string, string> = {};
  classList = { toggle: (_c: string, _on?: boolean) => undefined };
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  /** Own text plus the children's, as the DOM's textContent would read. */
  text(): string { return this.textContent + this.children.map(c => c.text()).join(''); }
  /** The accessible name, then the visible text: 'segmentS' for the segment tool's icon and key. */
  label(): string { return (this.attrs['aria-label'] ?? '') + this.text(); }
  all(): FakeEl[] { return [this, ...this.children.flatMap(c => c.all())]; }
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
  const host = new FakeEl('footer'), mapsHost = new FakeEl('div');
  const focusCanvas = vi.fn();
  const calls: string[] = [];
  const bar = createStatusbar({
    host: host as unknown as HTMLElement, mapsHost: mapsHost as unknown as HTMLElement,
    onTool: t => calls.push(`tool ${t}`), onGuide: () => calls.push('guide'), onHideGuides: () => calls.push('hide'), onTidyGuides: () => calls.push('tidy'), onSym: () => calls.push('sym'),
    onUndo: () => calls.push('undo'), onRedo: () => calls.push('redo'), onFit: () => calls.push('fit'), onChannel: c => calls.push(`channel ${c}`),
    onWarning: () => undefined, focusCanvas,
  });
  const arrangement = buildArrangement(starters[0].geometry);
  bar.setBuilt({ geometry: starters[0].geometry, arrangement, snaps: [], cellSymmetries: [], ms: 3 });
  bar.setNotes(['a note']);
  const noteBtn = host.all().find(c => c.className.includes('sb-notes'))!;
  const panel = host.all().find(c => c.className.includes('sb-panel'))!;
  const button = (label: string) => [...host.all(), ...mapsHost.all()].find(c => c.tag === 'button' && c.label() === label)!;
  return { host, mapsHost, bar, noteBtn, panel, focusCanvas, calls, button };
}

test('the bar groups its buttons by kind: draw, edit, guide, mode, history, view; the readout sits at the right', () => {
  const { host } = setup();
  expect(host.children.map(c => c.className)).toEqual(['grpb ed', 'grpb ed', 'grpb ed', 'grpb ed', 'grpb ed', 'grpb', 'read', 'sb-panel']);
  const groups = host.children.slice(0, 6).map(g => g.children.map(b => b.label()));
  expect(groups).toEqual([['segmentS', 'lineL', 'circleC', 'arcA'], ['eraseE', 'selectV', 'paintP'], ['guideG', 'hide guidesH', 'delete unused guides'], ['offM'], ['undo', 'redo'], ['fitF']]);
  const read = host.children[6];
  expect(read.children.map(c => c.className)).toEqual(['sb-sym', 'sb-warn', 'sb-notes', 'sb-ms']);
  expect(read.children[3].textContent).toBe('3 ms');
});

test('channel buttons sit in their own host (the 3D stage head), not the bar', () => {
  const { host, mapsHost } = setup();
  expect(mapsHost.children.map(c => c.className)).toEqual(['grpb maps']);
  expect(mapsHost.children[0].children.map(b => b.text())).toEqual(['lit1', 'ALB2', 'NRM3', 'HGT4', 'RGH5', 'AO6']); // each shows its key, as the tools do
  expect(host.all().some(c => /^(lit|ALB)\d?$/.test(c.text()))).toBe(false);
});

test('channel buttons fire onChannel and follow setChannel', () => {
  const { mapsHost, bar, button, calls, focusCanvas } = setup();
  const pressed = () => mapsHost.all().filter(c => c.attrs['aria-pressed'] === 'true' && /^(lit|albedo|normal|height|roughness|ambient occlusion)/.test(c.label())).map(c => c.attrs['aria-label']);
  expect(pressed()).toEqual(['lit']);
  const b = button('albedoALB2');
  expect(b.title).toBe('albedo (2)');
  expect(b.text()).toBe('ALB2');
  button('ambient occlusionAO6').fire('click');
  expect(calls).toEqual(['channel ao']);
  expect(focusCanvas).toHaveBeenCalledTimes(1);
  bar.setChannel('height');
  expect(pressed()).toEqual(['height']);
  expect(button('ambient occlusionAO6').title).toBe('ambient occlusion (6)');
});

test('every bar button does its action, then hands focus back to the canvas', () => {
  const { button, calls, focusCanvas } = setup();
  const labels = ['segmentS', 'lineL', 'circleC', 'arcA', 'eraseE', 'selectV', 'guideG', 'offM', 'undo', 'redo', 'fitF'];
  for (const l of labels) button(l).fire('click');
  expect(calls).toEqual(['tool segment', 'tool line', 'tool circle', 'tool arc', 'tool erase', 'tool select', 'guide', 'sym', 'undo', 'redo', 'fit']);
  expect(focusCanvas).toHaveBeenCalledTimes(labels.length);
});

test('a named button shows its icon and key, and its name only on hover', () => {
  const { button } = setup();
  const named = [['segmentS', 'S', 'segment (S)'], ['guideG', 'G', 'guide (G)'], ['offM', 'M', 'symmetry: off (M)'], ['undo', '', 'undo (Ctrl+Z)'], ['redo', '', 'redo (Ctrl+Y)'], ['fitF', 'F', 'fit (F)']];
  for (const [l, key, title] of named) {
    const b = button(l);
    expect(b.text()).toBe(key);
    expect(b.title).toBe(title);
    expect(b.all().some(c => c.innerHTML.startsWith('<svg'))).toBe(true);
  }
});

test('the symmetry button swaps its icon with the mode', () => {
  const { bar, button } = setup();
  const svg = (l: string) => button(l).all().find(c => c.innerHTML.startsWith('<svg'))!.innerHTML;
  const off = svg('offM');
  bar.setSymMode('mirror');
  const mirror = svg('mirrorM');
  expect(button('mirrorM').title).toBe('symmetry: mirror (M)');
  bar.setSymMode('rotate');
  const rotate = svg('rotateM');
  expect(button('rotateM').title).toBe('symmetry: rotate (M)');
  bar.setSymMode('full');
  expect(new Set([off, mirror, rotate, svg('fullM')]).size).toBe(4);
});

test('the symmetry button shows the mode; the pressed tool and toggles are marked', () => {
  const { bar, button, host } = setup();
  expect(button('offM').attrs['aria-pressed']).toBe('false');
  bar.setSymMode('mirror');
  expect(button('mirrorM').attrs['aria-pressed']).toBe('true');
  bar.setSymMode('full');
  expect(button('fullM').attrs['aria-pressed']).toBe('true');
  bar.setTool('arc', true);
  const pressed = host.all().filter(c => c.attrs['aria-pressed'] === 'true').map(c => c.label());
  expect(pressed).toEqual(['arcA', 'guideG', 'fullM']); // the bar only: the channels sit over the 3D view
});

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

test('setHistory dims undo or redo with aria-disabled and leaves the titles alone', () => {
  const { button, bar } = setup();
  bar.setHistory(false, true);
  expect(button('undo').attrs['aria-disabled']).toBe('true');
  expect(button('redo').attrs['aria-disabled']).toBe('false');
  expect(button('undo').title).toBe('undo (Ctrl+Z)');
  expect(button('redo').title).toBe('redo (Ctrl+Y)');
  button('undo').fire('click'); // a dimmed button is a harmless click, not a disabled one
  expect(button('undo').attrs['disabled']).toBeUndefined();
});

test('the guide group: hide toggles (and shows pressed), tidy asks to delete unused guides', () => {
  const { host, bar: sb, calls } = setup();
  const [, hide, tidy] = host.children[2].children;
  hide.fire('click'); tidy.fire('click');
  expect(calls.slice(-2)).toEqual(['hide', 'tidy']);
  sb.setGuidesHidden(true);
  expect(hide.attrs['aria-pressed']).toBe('true');
});
