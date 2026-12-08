// The presets panel, with a minimal fake DOM (the suite runs in node).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Recipe } from '../../src/editor/recipe';
import { builtinSlots, plainRecipe, type BuiltinSlot, type SlotId } from '../../src/editor/slots';
import { createPresets } from '../../src/ui/presets';
import { createSession } from '../../src/ui/session';
import { createSlotStore, SLOT_PREFIX } from '../../src/ui/slotStore';
import type { Thumb, Thumbs } from '../../src/ui/thumbs';

type L = (e: unknown) => void;
class FakeEl {
  tag: string; className = ''; textContent = ''; innerHTML = ''; title = ''; hidden = false; type = ''; value = ''; scrollTop = 0;
  children: FakeEl[] = []; listeners: Record<string, L[]> = {}; attrs: Record<string, string> = {}; classes = new Set<string>();
  classList = {
    toggle: (c: string, on?: boolean) => { const want = on ?? !this.classes.has(c); if (want) this.classes.add(c); else this.classes.delete(c); return want; },
    contains: (c: string) => this.classes.has(c),
  };
  constructor(tag: string) { this.tag = tag; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener(t: string, f: L) { (this.listeners[t] ??= []).push(f); }
  append(...c: FakeEl[]) { this.children.push(...c); }
  replaceChildren(...c: FakeEl[]) { this.children = c; }
  focus() { this.focused = true; }
  click() { this.fire('click'); }
  accept = ''; files: { text(): Promise<string> }[] | null = null;
  focused = false;
  all(): FakeEl[] { return [this, ...this.children.flatMap(c => c.all())]; }
  fire(t: string, e: unknown = {}) { for (const f of this.listeners[t] ?? []) f({ stopPropagation() {}, preventDefault() {}, ...(e as object) }); }
  has(c: string) { return this.className.split(' ').includes(c) || this.classes.has(c); }
}
beforeEach(() => { vi.stubGlobal('document', { createElement: (t: string) => new FakeEl(t) }); });
afterEach(() => vi.unstubAllGlobals());

class FakeStorage {
  m = new Map<string, string>();
  get length(): number { return this.m.size; }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.m.set(k, v); }
  removeItem(k: string): void { this.m.delete(k); }
}

const recipeOf = (lattice: 'square' | 'triangle' | 'hexagon', density: 2 | 3 | 4 = 3): Recipe => ({ ...plainRecipe(lattice), snapDensity: density });
const builtins: BuiltinSlot[] = [
  ...builtinSlots([]),
  { id: 'sq.json', kind: 'builtin', name: 'Sq one', tab: 'square', recipe: recipeOf('square', 4) },
  { id: 'sq2.json', kind: 'builtin', name: 'Sq two', tab: 'square', recipe: recipeOf('square', 2) },
  { id: 'tri.json', kind: 'builtin', name: 'Tri one', tab: 'triangle', recipe: recipeOf('triangle', 4) },
  { id: 'hex.json', kind: 'builtin', name: 'Hex one', tab: 'hexagon', recipe: recipeOf('hexagon', 4) },
];

function setup(prep?: (storage: FakeStorage) => void, thumb: (r: Recipe) => Thumb = () => ({ svg: '<svg/>' })) {
  const storage = new FakeStorage();
  prep?.(storage);
  const listeners: ((e: { key: string | null }) => void)[] = [];
  const store = createSlotStore(storage as unknown as Storage, builtins, () => {}, { addEventListener: (_t, cb) => { listeners.push(cb); } });
  const session = createSession(store, builtins);
  const thumbs: Thumbs = { get: (r, cb) => cb(thumb(r)), put: () => {}, dispose: () => {} };
  const host = new FakeEl('section');
  const opened: SlotId[] = [];
  const actions: unknown[] = [];
  const focusCanvas = vi.fn();
  const presets = createPresets({
    host: host as unknown as HTMLElement, store, session, thumbs, builtins,
    onOpen: id => { opened.push(id); session.open(id); presets.sync(); },
    onAction: a => { actions.push(a); },
    focusCanvas,
  });
  const q = (pred: (e: FakeEl) => boolean) => host.all().filter(pred);
  const btn = (label: string) => q(e => e.tag === 'button' && e.attrs['aria-label'] === label)[0];
  const tab = (name: string) => q(e => e.tag === 'button' && e.attrs['aria-label'] === name && e.has('tab'))[0];
  const thumbBtns = () => q(e => e.tag === 'button' && e.has('thumb'));
  const names = () => thumbBtns().map(b => b.attrs['aria-label']);
  const ev = (key: string | null) => { for (const l of listeners) l({ key }); };
  return { storage, store, session, host, opened, actions, presets, focusCanvas, q, btn, tab, thumbBtns, names, ev };
}

describe('presets panel', () => {
  test('three tabs filter the grid and never call onOpen', () => {
    const s = setup();
    expect(s.names()).toEqual(['plain', 'Sq one', 'Sq two']);
    s.tab('triangle').fire('click');
    expect(s.names()).toEqual(['plain', 'Tri one']);
    s.tab('hexagon').fire('click');
    expect(s.names()).toEqual(['plain', 'Hex one']);
    s.tab('square').fire('click');
    expect(s.names()).toEqual(['plain', 'Sq one', 'Sq two']);
    expect(s.opened).toEqual([]);
    expect(s.session.openId()).toBe('plain-square');
    expect(s.session.history().present().geometry.skeleton.lattice).toBe('square');
  });

  test('the all tab lists every lattice in tab order, and opening a slot keeps it', () => {
    const s = setup();
    s.tab('all').fire('click');
    expect(s.names()).toEqual(['plain', 'Sq one', 'Sq two', 'plain', 'Tri one', 'plain', 'Hex one']);
    s.thumbBtns()[4].fire('click');
    s.presets.setTab('triangle'); // what main does after an open
    expect(s.tab('all').attrs['aria-pressed']).toBe('true');
    expect(s.names()).toHaveLength(7);
    expect(s.tab('all').title).toBe('all');
    s.tab('all').fire('click'); // the open tab folds, as the lattice tabs do
    expect(s.host.has('folded')).toBe(true);
    s.tab('hexagon').fire('click'); // another tab leaves all and unfolds
    expect([s.host.has('folded'), s.names()]).toEqual([false, ['plain', 'Hex one']]);
  });

  test('search keeps the open tab’s slots whose name holds the text, any case; Esc clears it, then leaves', () => {
    const s = setup();
    const search = s.q(e => e.tag === 'input' && e.attrs['aria-label'] === 'search presets')[0];
    search.value = ' ONE '; search.fire('input');
    expect(s.names()).toEqual(['Sq one']);
    s.tab('all').fire('click');
    expect(s.names()).toEqual(['Sq one', 'Tri one', 'Hex one']);
    search.value = 'nothing like it'; search.fire('input');
    expect(s.names()).toEqual([]);
    s.focusCanvas.mockClear(); // the tab click returned focus to the canvas
    search.fire('keydown', { key: 'Escape' });
    expect([search.value, s.names().length]).toEqual(['', 7]);
    expect(s.focusCanvas).not.toHaveBeenCalled();
    search.fire('keydown', { key: 'Escape' });
    expect(s.focusCanvas).toHaveBeenCalledTimes(1);
  });

  test("the open tab on start is the open slot's home tab", () => {
    const s = setup(st => st.setItem('technetile.slots', JSON.stringify({ version: 1, open: 'hex.json', own: [], nextOwn: 1 })));
    expect(s.tab('hexagon').attrs['aria-pressed']).toBe('true');
    expect(s.tab('square').attrs['aria-pressed']).toBe('false');
    expect(s.names()).toEqual(['plain', 'Hex one']);
  });

  test('yours shows only edited and own slots', () => {
    const s = setup(st => st.setItem(SLOT_PREFIX + 'sq2.json', JSON.stringify({ ...recipeOf('square', 3) })));
    const yours = s.btn('yours');
    expect(yours.title).toBe('yours');
    expect(yours.attrs['aria-pressed']).toBe('false');
    yours.fire('click');
    expect(yours.attrs['aria-pressed']).toBe('true');
    expect(s.names()).toEqual(['Sq two']);
    s.session.saveAsNew();
    s.presets.sync();
    expect(s.names()).toHaveLength(2);
    expect(s.names()).toContain('Sq two');
    yours.fire('click');
    expect(s.names()).toHaveLength(4);
  });

  test('clicking a thumbnail opens its slot', () => {
    const s = setup();
    s.thumbBtns()[1].fire('click');
    expect(s.opened).toEqual(['sq.json']);
    expect(s.focusCanvas).toHaveBeenCalled();
  });

  test('the open slot is pressed and edited slots are marked', () => {
    const s = setup(st => st.setItem(SLOT_PREFIX + 'sq2.json', JSON.stringify(recipeOf('square', 3))));
    const [plain, one, two] = s.thumbBtns();
    expect(plain.attrs['aria-pressed']).toBe('true');
    expect(one.attrs['aria-pressed']).toBe('false');
    expect(two.has('edited')).toBe(true);
    expect(one.has('edited')).toBe(false);
    expect(plain.has('edited')).toBe(false);
    s.session.open('sq.json');
    s.presets.sync();
    expect(s.thumbBtns()[1].attrs['aria-pressed']).toBe('true');
    expect(s.thumbBtns()[0].attrs['aria-pressed']).toBe('false');
    s.session.saveAsNew();
    s.presets.sync();
    expect(s.thumbBtns()[1].has('edited')).toBe(true); // an own slot is always marked
  });

  test('the action row is save as new, rename and delete; rename and delete only for own', () => {
    const s = setup();
    expect(s.btn('reset')).toBeUndefined();
    expect(s.btn('delete').hidden).toBe(true);
    expect(s.btn('rename').hidden).toBe(true);
    s.btn('save as new').fire('click');
    expect(s.actions).toEqual(['save']);
    s.session.saveAsNew();
    s.presets.sync();
    expect(s.btn('delete').hidden).toBe(false);
    expect(s.btn('rename').hidden).toBe(false);
    for (const l of ['save as new', 'rename', 'delete']) expect(s.btn(l).title).toBe(l);
  });

  test('delete needs two clicks', () => {
    const s = setup();
    s.session.saveAsNew();
    s.presets.sync();
    const del = s.btn('delete');
    del.fire('click');
    expect(del.attrs['aria-pressed']).toBe('true');
    expect(s.actions).toEqual([]);
    del.fire('pointerleave', { pointerType: 'mouse' });
    expect(del.attrs['aria-pressed']).toBe('false');
    del.fire('click');
    del.fire('blur');
    expect(del.attrs['aria-pressed']).toBe('false');
    del.fire('click');
    del.fire('click');
    expect(s.actions).toEqual(['remove']);
    expect(del.attrs['aria-pressed']).toBe('false');
  });

  test('tabs carry their lattice name as label and title', () => {
    const s = setup();
    for (const n of ['all', 'square', 'triangle', 'hexagon']) expect(s.tab(n).title).toBe(n);
    expect(s.btn('yours').title).toBe('yours');
  });

  test('delete survives the pointerleave a touch release fires', () => {
    const s = setup();
    s.session.saveAsNew();
    s.presets.sync();
    const del = s.btn('delete');
    del.fire('click');
    del.fire('pointerleave', { pointerType: 'touch' });
    expect(del.attrs['aria-pressed']).toBe('true');
    del.fire('click');
    expect(s.actions).toEqual(['remove']);
  });

  test('rename: blur keeps the typed name', () => {
    const s = setup();
    s.session.saveAsNew();
    s.presets.sync();
    s.btn('rename').fire('click');
    const input = () => s.q(e => e.tag === 'input' && e.type === 'text')[0];
    input().value = 'Typed';
    input().fire('blur');
    expect(s.actions).toEqual([{ rename: 'Typed' }]);
    expect(input()).toBeUndefined();
  });

  test('rename: Enter during IME composition does nothing', () => {
    const s = setup();
    s.session.saveAsNew();
    s.presets.sync();
    s.btn('rename').fire('click');
    const input = () => s.q(e => e.tag === 'input' && e.type === 'text')[0];
    input().value = 'あ';
    input().fire('keydown', { key: 'Enter', isComposing: true });
    input().fire('keydown', { key: 'Enter', isComposing: false, keyCode: 229 }); // Safari's committing Enter
    expect(s.actions).toEqual([]);
    expect(input()).toBeDefined();
  });

  test('rename: Enter keeps, Esc cancels, empty restores the auto name', () => {
    const s = setup();
    s.session.saveAsNew();
    s.presets.sync();
    const input = () => s.q(e => e.tag === 'input' && e.type === 'text')[0];
    expect(input()).toBeUndefined();
    s.btn('rename').fire('click');
    expect(input().value).toBe('plain 2');
    input().value = 'Mine!';
    input().fire('keydown', { key: 'Enter' });
    expect(s.actions).toEqual([{ rename: 'Mine!' }]);
    expect(input()).toBeUndefined();
    s.btn('rename').fire('click');
    input().value = 'nope';
    input().fire('keydown', { key: 'Escape' });
    expect(s.actions).toEqual([{ rename: 'Mine!' }]);
    expect(input()).toBeUndefined();
    s.btn('rename').fire('click');
    input().value = '   ';
    input().fire('keydown', { key: 'Enter' });
    expect(s.actions).toEqual([{ rename: 'Mine!' }, { rename: null }]);
  });

  test("another tab's write refreshes the grid", () => {
    const s = setup();
    expect(s.thumbBtns()[2].has('edited')).toBe(false);
    s.storage.setItem(SLOT_PREFIX + 'sq2.json', JSON.stringify(recipeOf('square', 3)));
    s.ev(SLOT_PREFIX + 'sq2.json');
    expect(s.thumbBtns()[2].has('edited')).toBe(true);
    const own = { version: 1, open: 'plain-square', own: [{ id: 'own-1', name: 'Far', auto: 'plain 2', tab: 'square' }], nextOwn: 2 };
    s.storage.setItem(SLOT_PREFIX + 'own-1', JSON.stringify(recipeOf('square', 4)));
    s.storage.setItem('technetile.slots', JSON.stringify(own));
    s.ev('technetile.slots');
    expect(s.names()).toContain('Far');
  });

  test('a failed or unparseable slot shows an empty frame titled with its error', () => {
    const s = setup(st => st.setItem(SLOT_PREFIX + 'sq.json', '{"nope":1}'), r => r === builtins.find(b => b.id === 'sq2.json')!.recipe ? { error: 'timeout' } : { svg: '<svg/>' });
    const [, broken, failed] = s.thumbBtns();
    const pic = (b: FakeEl) => b.children.find(c => c.has('pic'))!;
    expect(pic(broken).innerHTML).toBe('');
    expect(broken.title).toBe(s.store.broken('sq.json'));
    expect(broken.title).not.toBe('');
    expect(broken.attrs['aria-label']).toBe('Sq one');
    expect(pic(failed).innerHTML).toBe('');
    expect(failed.title).toBe('timeout');
    expect(pic(s.thumbBtns()[0]).innerHTML).toBe('<svg/>');
  });

  test('every thumbnail shows its name under the picture, hidden from screen readers (the button is named)', () => {
    const s = setup(st => st.setItem(SLOT_PREFIX + 'sq.json', '{"nope":1}'));
    for (const b of s.thumbBtns()) {
      expect(b.children.map(c => c.className)).toEqual(['pic', 'name']);
      const name = b.children[1];
      expect(name.textContent).toBe(b.attrs['aria-label']);
      expect(name.attrs['aria-hidden']).toBe('true');
    }
  });

  test('a slot with no recipe and no error is an empty frame titled with its name and can be deleted', () => {
    const s = setup(st => st.setItem('technetile.slots', JSON.stringify({ version: 1, open: 'plain-square', own: [{ id: 'own-1', name: null, auto: 'Ghost 1', tab: 'square' }], nextOwn: 2 })));
    const ghost = s.thumbBtns().find(b => b.attrs['aria-label'] === 'Ghost 1')!;
    expect(s.store.recipe('own-1')).toBe(null);
    expect(ghost.children.find(c => c.has('pic'))!.innerHTML).toBe('');
    expect(ghost.title).toBe('Ghost 1');
    ghost.fire('click');
    expect(s.opened).toEqual(['own-1']);
    expect(s.btn('delete').hidden).toBe(false);
  });

  test('sync after a lattice change leaves the tab where it was', () => {
    const s = setup();
    s.tab('triangle').fire('click');
    s.session.history().commit({ ...plainRecipe('hexagon') });
    s.presets.sync();
    expect(s.tab('triangle').attrs['aria-pressed']).toBe('true');
    expect(s.names()).toEqual(['plain', 'Tri one']);
    s.presets.setTab('hexagon');
    expect(s.names()).toEqual(['plain', 'Hex one']);
  });

  test('clicking the open tab folds the grid; clicking it again unfolds', () => {
    const s = setup();
    expect(s.host.has('folded')).toBe(false);
    s.tab('square').fire('click');
    expect(s.host.has('folded')).toBe(true);
    expect(s.tab('square').attrs['aria-pressed']).toBe('true');
    s.tab('square').fire('click');
    expect(s.host.has('folded')).toBe(false);
    s.tab('square').fire('click');
    s.tab('triangle').fire('click');
    expect(s.host.has('folded')).toBe(false);
    expect(s.tab('triangle').attrs['aria-pressed']).toBe('true');
    expect(s.opened).toEqual([]);
  });

  test("save as new after a lattice change shows the new slot's tab with it pressed", () => {
    const s = setup();
    s.session.history().commit(plainRecipe('hexagon'));
    s.presets.sync();
    expect(s.tab('square').attrs['aria-pressed']).toBe('true'); // a lattice edit alone leaves the tab
    const id = s.session.saveAsNew();
    s.presets.setTab('hexagon'); // what main's shown() does for the open slot's home tab
    expect(s.tab('hexagon').attrs['aria-pressed']).toBe('true');
    expect(s.tab('square').attrs['aria-pressed']).toBe('false');
    expect(s.thumbBtns().find(b => b.attrs['aria-pressed'] === 'true')?.attrs['aria-label']).toBe(s.store.index().own.find(o => o.id === id)!.auto);
  });

  test('setTab to the current tab keeps the fold; to another tab unfolds', () => {
    const s = setup();
    s.tab('square').fire('click');
    s.presets.setTab('square');
    expect(s.host.has('folded')).toBe(true);
    s.presets.setTab('triangle');
    expect(s.host.has('folded')).toBe(false);
  });
});

test('back up asks for the file; load reads the chosen file and reports its text', async () => {
  const s = setup();
  s.btn('back up presets').fire('click');
  expect(s.actions).toEqual(['backup']);
  const picker = s.q(e => e.tag === 'input' && e.type === 'file')[0];
  let picked = 0;
  picker.addEventListener('click', () => { picked++; });
  s.btn('load presets').fire('click');
  expect(picked).toBe(1);
  picker.files = [{ text: async () => '{"x":1}' }];
  picker.fire('change');
  await new Promise(r => setTimeout(r, 0));
  expect(s.actions).toEqual(['backup', { load: '{"x":1}' }]);
  expect(picker.value).toBe('');
});
