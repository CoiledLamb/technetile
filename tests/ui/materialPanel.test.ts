// The sidebar's material section, with a minimal fake DOM (the suite runs in node).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Look } from '../../src/editor/look';
import { MARBLE_DEFAULT, MARBLE_PRESETS, type Marble, type Material } from '../../src/editor/material';
const mb = (m: Material | null | undefined): Marble => m as Marble;
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { createMaterialPanel } from '../../src/ui/materialPanel';
import { TERRAZZO_DEFAULT } from '../../src/editor/terrazzo';
import { createSidebar } from '../../src/ui/sidebar';

vi.mock('../../src/ui/icons', () => ({ icon: () => new FakeEl('svg') }));

type L = (e: unknown) => void;
class FakeEl {
  tag: string; className = ''; textContent = ''; title = ''; hidden = false; type = ''; value = ''; min = ''; max = ''; step = '';
  children: FakeEl[] = []; listeners: Record<string, L[]> = {}; attrs: Record<string, string> = {};
  classes = new Set<string>();
  classList = { toggle: (c: string, on?: boolean) => { if (on ?? !this.classes.has(c)) this.classes.add(c); else this.classes.delete(c); } };
  constructor(tag: string) { this.tag = tag; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  all(): FakeEl[] { return [this, ...this.children.flatMap(c => c.all())]; }
  addEventListener(t: string, f: L) { (this.listeners[t] ??= []).push(f); }
  append(...c: FakeEl[]) { this.children.push(...c); }
  replaceChildren(...c: FakeEl[]) { this.children = c; }
  focus() {}
  fire(t: string, e: object = {}) { for (const f of this.listeners[t] ?? []) f(e); }
}
beforeEach(() => { vi.stubGlobal('document', { createElement: (t: string) => new FakeEl(t) }); });
afterEach(() => vi.unstubAllGlobals());

function setup(start: Recipe = GREY_CUBE) {
  const host = new FakeEl('div');
  let present: Recipe = start;
  const commits: Recipe[] = [], previews: Look[] = [];
  const panel = createMaterialPanel(host as unknown as HTMLElement, {
    recipe: () => present,
    commit: r => { commits.push(r); present = r; panel.sync(r); },
    preview: l => previews.push(l), focusCanvas: () => undefined,
  });
  const byLabel = (l: string) => host.all().find(e => e.attrs['aria-label'] === l)!;
  const button = (text: string) => host.all().find(e => e.tag === 'button' && e.textContent === text)!;
  const rows = host.children.filter(c => c.className.startsWith('row') && c.attrs['data-material'] !== 'terrazzo');
  const tzRows = host.children.filter(c => c.className.startsWith('row') && c.attrs['data-material'] === 'terrazzo');
  const err = host.children.find(c => c.className === 'sd-err')!;
  return { host, panel, byLabel, button, rows, tzRows, err, commits, previews, set: (r: Recipe) => { present = r; panel.sync(r); } };
}
const type = (el: FakeEl, v: string, ev: 'input' | 'change') => { el.value = v; el.fire(ev); };

test('choosing marble commits the default; none removes the key', () => {
  const { button, commits } = setup();
  button('marble').fire('click');
  expect(commits[0].material).toEqual(MARBLE_DEFAULT);
  button('none').fire('click');
  expect('material' in commits[1]).toBe(false);
});

test('a slider previews while it moves and commits once on release', () => {
  const { byLabel, commits, previews } = setup({ ...GREY_CUBE, material: MARBLE_DEFAULT });
  const veins = byLabel('veins');
  expect([veins.type, veins.min, veins.max, veins.step]).toEqual(['range', '0', '1', '0.01']);
  type(veins, '0.5', 'input');
  type(veins, '0.6', 'input');
  expect(previews.map(l => mb(l.material).veins)).toEqual([0.5, 0.6]);
  expect(commits).toHaveLength(0);
  veins.fire('change');
  expect(commits).toHaveLength(1);
  expect(commits[0].material).toEqual({ ...MARBLE_DEFAULT, veins: 0.6 });
});

test('a colour swatch previews and commits in lower case', () => {
  const { byLabel, commits, previews } = setup({ ...GREY_CUBE, material: MARBLE_DEFAULT });
  const vein = byLabel('vein colour');
  expect(vein.type).toBe('color');
  type(vein, '#AABBCC', 'input');
  expect(mb(previews[0].material).colours.vein).toBe('#aabbcc');
  vein.fire('change');
  expect(mb(commits[0].material).colours).toEqual({ ...MARBLE_DEFAULT.colours, vein: '#aabbcc' });
});

test('reroll commits a different seed and nothing else', () => {
  const { byLabel, commits } = setup({ ...GREY_CUBE, material: MARBLE_DEFAULT });
  byLabel('reroll').fire('click');
  expect(commits).toHaveLength(1);
  const { seed, ...rest } = commits[0].material!;
  const { seed: seed0, ...rest0 } = MARBLE_DEFAULT;
  expect(seed).not.toBe(seed0);
  expect(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff).toBe(true);
  expect(rest).toEqual(rest0);
});

test('an out-of-range width shows its error under the row and commits nothing', () => {
  const { byLabel, err, commits, previews } = setup({ ...GREY_CUBE, material: MARBLE_DEFAULT });
  type(byLabel('vein width'), '50', 'input');
  expect(previews).toHaveLength(0);
  type(byLabel('vein width'), '50', 'change');
  expect(commits).toHaveLength(0);
  expect(err.textContent).toBe('0.2–40 mm');
  expect(err.hidden).toBe(false);
  expect(previews.at(-1)?.material).toEqual(MARBLE_DEFAULT); // back to what is stored
  type(byLabel('flow'), '180', 'change');
  expect(err.textContent).toBe('0–180°');
  type(byLabel('vein width'), '8', 'change');
  expect(mb(commits[0].material).widthMm).toBe(8);
  expect(err.hidden).toBe(true);
});

test('finish is a seg; sync shows the stored values', () => {
  const m = { ...MARBLE_DEFAULT, finish: 'honed' as const, flowDeg: 75, widthMm: 2.5 };
  const { button, byLabel, commits, set } = setup({ ...GREY_CUBE, material: m });
  expect(button('honed').attrs['aria-pressed']).toBe('true');
  expect(byLabel('flow').value).toBe('75');
  expect(byLabel('vein width').value).toBe('2.5');
  button('polished').fire('click');
  expect(mb(commits[0].material).finish).toBe('polished');
  set({ ...GREY_CUBE, material: { ...m, cloud: 0.9 } });
  expect(byLabel('cloud').value).toBe('0.9');
});

test('without a material the marble rows are hidden', () => {
  const { rows, set, button } = setup();
  expect(rows[0].hidden).toBe(false); // type
  expect(rows.slice(1).every(r => r.hidden)).toBe(true);
  expect(button('none').attrs['aria-pressed']).toBe('true');
  set({ ...GREY_CUBE, material: MARBLE_DEFAULT });
  const label = (r: FakeEl) => r.children[0].textContent;
  const swirlOnly = ['dark↔light', 'calm↔busy', 'tones'];
  expect(rows.filter(r => r.hidden).map(label)).toEqual(swirlOnly);
});

test('a swirl stone shows its own dials, and its tones in place of the three colours', () => {
  const { rows, set, byLabel, commits } = setup();
  const label = (r: FakeEl) => r.children[0].textContent;
  set({ ...GREY_CUBE, material: { ...MARBLE_DEFAULT, ...MARBLE_PRESETS.verde } });
  expect(rows.filter(r => r.hidden).map(label)).toEqual(['colours']);
  expect(byLabel('tone 1').value).toBe('#1a4f30');
  type(byLabel('tone 5'), '#ccddcc', 'change');
  expect(mb(commits[0].material).tones).toEqual(['#1a4f30', '#2b6e45', '#44895c', '#74a87f', '#ccddcc']);
  set({ ...GREY_CUBE, material: { ...MARBLE_DEFAULT, swirl: 0.5 } });
  expect(rows.filter(r => r.hidden).map(label)).toEqual(['tones']);
});

test('a preset without tones drops the last stone\'s tones', () => {
  const { byLabel, commits, set } = setup();
  set({ ...GREY_CUBE, material: { ...MARBLE_DEFAULT, ...MARBLE_PRESETS.verde } });
  type(byLabel('preset'), 'azul', 'change');
  expect(mb(commits[0].material).tones).toBeUndefined();
  expect(mb(commits[0].material).swirl).toBe(MARBLE_PRESETS.azul.swirl);
});

test('with no texture period the sidebar\'s material panel still commits', () => {
  const host = new FakeEl('aside');
  let present: Recipe = GREY_CUBE;
  const commits: Recipe[] = [];
  const sb = createSidebar({
    host: host as unknown as HTMLElement, recipe: () => present, built: () => null,
    commit: r => { commits.push(r); present = r; sb.sync(r); },
    preview: () => undefined, rect: () => null, focusCanvas: () => undefined,
  });
  const section = host.all().find(e => e.tag === 'section' && e.children[0]?.children[0]?.textContent === 'material')!;
  section.all().find(e => e.tag === 'button' && e.textContent === 'marble')!.fire('click');
  expect(commits[0].material).toEqual(MARBLE_DEFAULT);
});

test('a preset sets every look field, keeps seed and flow, and shows until an edit', () => {
  const { byLabel, commits, set } = setup();
  set({ ...GREY_CUBE, material: { ...MARBLE_DEFAULT, seed: 7, flowDeg: 100 } });
  expect(byLabel('preset').value).toBe('');
  type(byLabel('preset'), 'arabescato', 'change');
  expect(commits.at(-1)!.material).toEqual({ ...MARBLE_PRESETS.arabescato, type: 'marble', seed: 7, flowDeg: 100 });
  expect(byLabel('preset').value).toBe('arabescato');
  type(byLabel('fracture'), '0.5', 'change');
  expect(mb(commits.at(-1)!.material).fracture).toBe(0.5);
  expect(byLabel('preset').value).toBe('');
});

test('terrazzo: choosing it commits the default; its rows show, marble\'s hide; more opens the rest', () => {
  const { button, byLabel, commits, rows, tzRows } = setup();
  button('terrazzo').fire('click');
  expect(commits[0].material).toEqual(TERRAZZO_DEFAULT);
  expect(rows.slice(1).every(r => r.hidden)).toBe(true);
  const label = (r: FakeEl) => r.children[0].textContent;
  const shown = () => tzRows.filter(r => !r.hidden).map(label).filter(l => l !== '');
  expect(shown()).toEqual(['preset', 'binder', 'chips', 'size', 'spread', 'density', 'shape', 'polish', 'scatter', 'layout']);
  byLabel('more terrazzo controls').fire('click');
  expect(shown()).toContain('holes');
  expect(byLabel('more terrazzo controls').attrs['aria-expanded']).toBe('true');
  expect(byLabel('more terrazzo controls').className).toContain('k-btn');
  type(byLabel('density'), '0.4', 'change');
  expect(commits.at(-1)!.material).toMatchObject({ type: 'terrazzo', density: 0.4 });
  type(byLabel('chip 1 source'), 'marble:verde', 'change');
  expect((commits.at(-1)!.material as { chips: unknown[] }).chips[0]).toMatchObject({ source: 'marble', marble: 'verde' });
  type(byLabel('chip 2 share'), '50', 'change');
  expect((commits.at(-1)!.material as { chips: { share: number }[] }).chips[1].share).toBe(0.5);
  byLabel('add chip').fire('click');
  expect((commits.at(-1)!.material as { chips: unknown[] }).chips).toHaveLength(4);
  button('marble').fire('click');
  expect(commits.at(-1)!.material).toEqual(MARBLE_DEFAULT);
  expect(tzRows.every(r => r.hidden)).toBe(true);
});
