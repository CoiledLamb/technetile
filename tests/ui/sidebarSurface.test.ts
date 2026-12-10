// The sidebar's Surface section, with a minimal fake DOM (the suite runs in node).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { BEVELS, DEFAULT_SURFACE, type Surface } from '../../src/editor/surface';
import { createSidebar } from '../../src/ui/sidebar';
import type { Built } from '../../src/editor/kernelClient';
import { buildArrangement } from '../../src/kernel';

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

function setup(rect: { wMm: number; hMm: number } | null = { wMm: 300, hMm: 300 }, surface?: Surface, built: () => Built | null = () => null, start?: Recipe) {
  const host = new FakeEl('aside');
  let present: Recipe = start ?? { ...GREY_CUBE, surface: surface ?? { ...DEFAULT_SURFACE } };
  const commits: Recipe[] = [], previews: Surface[] = [];
  const sb = createSidebar({
    host: host as unknown as HTMLElement, activeSlot: () => null, pickSlot: () => undefined,
    recipe: () => present, built,
    commit: r => { commits.push(r); present = r; sb.sync(r); },
    preview: l => previews.push(l.surface), rect: () => rect, focusCanvas: () => undefined,
  });
  const byLabel = (l: string) => host.all().find(e => e.attrs['aria-label'] === l)!;
  const section = host.all().find(e => e.tag === 'section' && e.children[0]?.children[0]?.textContent === 'surface')!;
  const err = section.children.find(c => c.className === 'sd-err')!;
  const auto = host.all().find(e => e.tag === 'button' && e.textContent === 'auto')!;
  const readout = host.all().find(e => e.tag === 'span' && /px\/m|^–$/.test(e.textContent))!;
  return { host, sb, byLabel, err, auto, readout, commits, previews, set: (r: Recipe) => { present = r; sb.sync(r); } };
}
const type = (el: FakeEl, v: string, ev: 'input' | 'change') => { el.value = v; el.fire(ev); };

test('typing previews without committing; change commits once', () => {
  const { byLabel, commits, previews } = setup();
  const gw = byLabel('grout width');
  type(gw, '5', 'input');
  expect(previews.map(s => s.groutMm)).toEqual([5]);
  expect(commits).toHaveLength(0);
  type(gw, '99', 'input'); // invalid: skipped
  expect(previews).toHaveLength(1);
  type(gw, '5', 'change');
  expect(commits).toHaveLength(1);
  expect(commits[0].surface.groutMm).toBe(5);
  expect(gw.step).toBe('0.5');
  expect(byLabel('texture x').step).toBe('1');
});

test('an out-of-range grout shows 0–20 mm and commits nothing', () => {
  const { byLabel, err, commits, host } = setup();
  type(byLabel('grout width'), '25', 'change');
  expect(commits).toHaveLength(0);
  expect(err.textContent).toBe('0–20 mm');
  expect(err.hidden).toBe(false);
  type(byLabel('grout depth'), '11', 'change');
  expect(err.textContent).toBe('0–10 mm');
  type(byLabel('grout width'), '4', 'change');
  expect(commits).toHaveLength(1);
  expect(err.hidden).toBe(true);
  expect(host.all().some(e => e.attrs['aria-label'] === 'bevel profile')).toBe(true);
});

test('auto clears the extent; editing x stores both counts', () => {
  const { byLabel, auto, commits } = setup({ wMm: 300, hMm: 150 }); // auto: 5 x 10
  expect(auto.attrs['aria-pressed']).toBe('true');
  expect([byLabel('texture x').value, byLabel('texture y').value]).toEqual(['5', '10']);
  type(byLabel('texture x'), '3', 'change');
  expect(commits[0].surface.extent).toEqual([3, 10]);
  expect(auto.attrs['aria-pressed']).toBe('false');
  auto.fire('click');
  expect(commits[1].surface.extent).toBeUndefined();
  expect(auto.attrs['aria-pressed']).toBe('true');
  type(byLabel('texture y'), '17', 'change');
  expect(commits).toHaveLength(2);
});

test('sync shows the present surface', () => {
  const { byLabel, set, readout } = setup({ wMm: 300, hMm: 300 });
  set({ ...GREY_CUBE, surface: { groutMm: 4.5, groutDepthMm: 1, bevel: 'pillow', bevelMm: 2, extent: [2, 4] } });
  expect(byLabel('grout width').value).toBe('4.5');
  expect(byLabel('grout depth').value).toBe('1');
  expect(byLabel('bevel profile').children.map(b => b.attrs['aria-pressed'])).toEqual(BEVELS.map(b => String(b === 'pillow')));
  expect(byLabel('bevel size').value).toBe('2');
  expect([byLabel('texture x').value, byLabel('texture y').value]).toEqual(['2', '4']);
  expect(readout.textContent).toBe('853 px/m'); // 1024 px over a 1.2 m long side
});

test('the bevel picker: one glyph per profile, named only in title and aria-label; a click commits it', () => {
  const { byLabel, commits } = setup();
  const group = byLabel('bevel profile');
  expect(group.children.map(c => c.attrs['aria-label'])).toEqual([...BEVELS]);
  for (const b of group.children) {
    expect(b.tag).toBe('button');
    expect(b.textContent).toBe('');
    expect(b.title).toBe(b.attrs['aria-label']);
  }
  const pressed = (): string[] => group.children.filter(b => b.attrs['aria-pressed'] === 'true').map(b => b.attrs['aria-label']);
  expect(pressed()).toEqual([DEFAULT_SURFACE.bevel]);
  group.children[BEVELS.indexOf('cove')].fire('click');
  expect(commits.map(r => r.surface.bevel)).toEqual(['cove']);
  expect(pressed()).toEqual(['cove']);
});

test('the bevel menu: the row shows the current glyph and the size; the glyph opens the menu, a pick closes it', () => {
  const { byLabel, host } = setup();
  const menu = byLabel('bevel profile');
  const pick = () => host.all().find(e => e.className === 'bevpick')!;
  const row = host.all().find(e => e.children.includes(pick()))!;
  expect(row.className).toBe('row two bevrow');
  expect(row.children[2]).toBe(menu); // the menu follows its button in the tab order
  expect(row.children[3].children.map(c => c.tag)).toEqual(['input', 'i']); // size field, no prefix, unit inside
  expect(row.children[3].children[1].textContent).toBe('mm');
  expect(pick().attrs['aria-label']).toBe(`bevel: ${DEFAULT_SURFACE.bevel}`);
  expect(menu.hidden).toBe(true);
  pick().fire('click');
  expect([menu.hidden, pick().attrs['aria-expanded']]).toEqual([false, 'true']);
  menu.children[BEVELS.indexOf('ogee')].fire('click');
  expect([menu.hidden, pick().attrs['aria-expanded']]).toEqual([true, 'false']);
  expect(pick().attrs['aria-label']).toBe('bevel: ogee');
  pick().fire('click');
  pick().fire('click');
  expect(menu.hidden).toBe(true);
});

test('the bevel menu closes on Esc and when focus leaves it, not when focus moves inside it', () => {
  const { byLabel, host } = setup();
  const menu = byLabel('bevel profile');
  const pick = host.all().find(e => e.className === 'bevpick')!;
  pick.fire('click');
  pick.fire('focusout', { relatedTarget: menu.children[3] });
  expect(menu.hidden).toBe(false);
  menu.children[3].fire('keydown', { key: 'Escape' });
  expect(menu.hidden).toBe(true);
  pick.fire('click');
  menu.children[3].fire('focusout', { relatedTarget: byLabel('bevel size') });
  expect(menu.hidden).toBe(true);
});

test('units sit inside the fields, on the last field of a row (the cell row carries one on each: CSS shows only the last)', () => {
  const { host } = setup();
  const units = host.all().filter(e => e.tag === 'i' && e.textContent !== '▾').map(e => e.textContent);
  expect(units).toEqual(['mm', 'mm', 'cells', 'pts', 'mm', 'mm', 'reps', 'mm', '°', 'mm', 'mm']); // cell w and h (the first hides in a two-field row); then marble's width and flow, terrazzo's size and gap
  expect(host.all().some(e => e.tag === 'section' && e.children[0]?.children[0]?.textContent === 'skeleton')).toBe(true);
});

test('auto toggles: clicked while on, it keeps the auto counts as fixed ones', () => {
  const { auto, commits } = setup({ wMm: 300, hMm: 150 }); // auto: 5 x 10
  expect(auto.attrs['aria-pressed']).toBe('true');
  auto.fire('click');
  expect(commits.map(r => r.surface.extent)).toEqual([[5, 10]]);
  expect(auto.attrs['aria-pressed']).toBe('false');
  auto.fire('click');
  expect(commits[1].surface.extent).toBeUndefined();
  expect(auto.attrs['aria-pressed']).toBe('true');
});

test('auto with no rectangular period has no counts to keep: a click while on changes nothing', () => {
  const { auto, commits } = setup(null);
  auto.fire('click');
  expect(commits).toHaveLength(0);
  expect(auto.attrs['aria-pressed']).toBe('true');
});

test('auto sits in a seg, like the other toggles', () => {
  const { auto, host } = setup();
  expect(host.all().find(e => e.children.includes(auto))!.className).toBe('seg');
});

test('no rectangular period: the readout shows a dash', () => {
  const { readout, byLabel } = setup(null, { ...DEFAULT_SURFACE, extent: [2, 3] });
  expect(readout.textContent).toBe('–');
  expect(byLabel('texture x').value).toBe('2');
});

test('a refused commit after a valid preview previews the present surface again', () => {
  const { byLabel, commits, previews } = setup();
  const gw = byLabel('grout width');
  type(gw, '5', 'input');
  type(gw, '25', 'change'); // out of range: refused
  expect(commits).toHaveLength(0);
  expect(previews.map(s => s.groutMm)).toEqual([5, DEFAULT_SURFACE.groutMm]);
});

test('each section title folds its section away and back', () => {
  const { host } = setup();
  for (const title of ['skeleton', 'surface']) {
    const sec = host.all().find(e => e.tag === 'section' && e.children[0]?.children[0]?.textContent === title)!;
    const fold = sec.children[0].children[0];
    expect([fold.tag, fold.attrs['aria-expanded']]).toEqual(['button', 'true']);
    fold.fire('click');
    expect([sec.classes.has('shut'), fold.attrs['aria-expanded']]).toEqual([true, 'false']);
    fold.fire('click');
    expect([sec.classes.has('shut'), fold.attrs['aria-expanded']]).toEqual([false, 'true']);
  }
});

test('points round a circle: shows the lattice count, commits a new one, refuses nonsense, clears at the lattice count', () => {
  const { byLabel, commits } = setup();
  const cs = byLabel('points round a circle');
  expect(cs.value).toBe('8'); // □'s own steps
  type(cs, '5', 'change');
  expect(commits.map(r => r.circleSteps)).toEqual([5]);
  expect(cs.value).toBe('5');
  type(cs, '99', 'change');
  expect(commits).toHaveLength(1);
  expect(cs.value).toBe('5');
  type(cs, '8', 'change');
  expect(commits).toHaveLength(2);
  expect('circleSteps' in commits[1]).toBe(false);
});

test('clear lines: one commit that erases every skeleton line; nothing without a build of the present', () => {
  const r: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, repeat: [3, 3] } };
  const built = (): Built => ({ geometry: r.geometry, arrangement: buildArrangement(r.geometry), snaps: [], cellSymmetries: [], ms: 0 });
  const { host, commits } = setup(undefined, undefined, built, r);
  const btn = host.all().find(e => e.tag === 'button' && e.textContent === 'clear lines')!;
  btn.fire('click');
  expect(commits).toHaveLength(1);
  expect(buildArrangement(commits[0].geometry).torus.faces).toHaveLength(1);
  const stale = setup(undefined, undefined, built); // present is the 1×1 grey cube, the build is 3×3
  stale.host.all().find(e => e.tag === 'button' && e.textContent === 'clear lines')!.fire('click');
  expect(stale.commits).toHaveLength(0);
});
