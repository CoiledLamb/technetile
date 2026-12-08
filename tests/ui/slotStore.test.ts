import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { validateLibrary } from '../../src/editor/library';
import { builtinSlots } from '../../src/editor/slots';
import { createSlotStore, migrateLegacy } from '../../src/ui/slotStore';

const DIR = new URL('../../starters/library/', import.meta.url);
const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, DIR), 'utf8'));
const onDisk = readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'index.json');
const { entries } = validateLibrary(read('index.json'), Object.fromEntries(onDisk.map(f => [f, read(f)])));
const builtins = builtinSlots(entries);
const starter = builtins.find(b => b.kind === 'builtin')!;

class FakeStorage {
  m = new Map<string, string>();
  failSet = false;
  failKey: string | null = null;
  log: string[] = [];
  get length(): number { return this.m.size; }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void {
    if (this.failSet || k === this.failKey) throw new Error('QuotaExceededError');
    this.log.push(`set ${k}`); this.m.set(k, v);
  }
  removeItem(k: string): void { this.log.push(`remove ${k}`); this.m.delete(k); }
  clear(): void { this.m.clear(); }
}
const asStorage = (s: FakeStorage): Storage => s as unknown as Storage;

class FakeEvents {
  cbs: ((e: { key: string | null }) => void)[] = [];
  addEventListener(_t: 'storage', cb: (e: { key: string | null }) => void): void { this.cbs.push(cb); }
  fire(key: string | null): void { for (const cb of this.cbs) cb({ key }); }
}

const edited = (n: number): Recipe => ({ ...GREY_CUBE, snapDensity: n === 3 ? 3 : 4 });
function open(s: FakeStorage, ev = new FakeEvents()) {
  const notices: string[] = [];
  const store = createSlotStore(asStorage(s), builtins, l => notices.push(l), ev);
  return { store, notices, ev };
}

describe('slot store', () => {
  test('write then read round-trips', () => {
    const s = new FakeStorage();
    const { store } = open(s);
    store.write('plain-square', edited(3));
    expect(store.recipe('plain-square')).toEqual(edited(3));
    expect(store.edited('plain-square')).toBe(true);
    expect(open(s).store.recipe('plain-square')).toEqual(edited(3));
    expect(store.recipe(starter.id)).toEqual(starter.recipe);
    expect(store.recipe('own-99')).toBeNull();
  });

  test("writing a builtin's default drops its entry and clears edited", () => {
    const s = new FakeStorage();
    const { store } = open(s);
    store.write(starter.id, edited(3));
    expect(s.getItem(`technetile.slot.${starter.id}`)).not.toBeNull();
    expect(store.yours().has(starter.id)).toBe(true);
    store.write(starter.id, starter.recipe);
    expect(s.getItem(`technetile.slot.${starter.id}`)).toBeNull();
    expect(store.edited(starter.id)).toBe(false);
    expect(store.yours().has(starter.id)).toBe(false);
    expect(store.recipe(starter.id)).toEqual(starter.recipe);
  });

  test('createOwn numbers never repeat', () => {
    const s = new FakeStorage();
    const { store } = open(s);
    const a = store.createOwn(edited(3), 'square', 'Mine 1');
    const b = store.createOwn(edited(4), 'hexagon', 'Mine 2');
    expect([a, b]).toEqual(['own-1', 'own-2']);
    store.remove(b);
    expect(store.createOwn(edited(3), 'square', 'Mine 3')).toBe('own-3');
    expect(open(s).store.index().nextOwn).toBe(4);
    expect(store.recipe(a)).toEqual(edited(3));
    expect(store.index().own.find(o => o.id === b)).toBeUndefined();
  });

  test('two tabs: index writes merge own slots', () => {
    const s = new FakeStorage();
    const a = open(s).store, b = open(s).store;
    const x = a.createOwn(edited(3), 'square', 'Mine 1');
    const y = b.createOwn(edited(4), 'triangle', 'Mine 2');
    expect(x).not.toBe(y);
    a.setOpen(y);
    const disk = open(s).store.index();
    expect(disk.own.map(o => o.id).sort()).toEqual([x, y].sort());
    expect(disk.nextOwn).toBe(3);
    expect(disk.open).toBe(y);
  });

  test("a slot deleted in another tab is not brought back by this tab's next write", () => {
    const s = new FakeStorage();
    const evA = new FakeEvents(), evB = new FakeEvents();
    const a = open(s, evA), b = open(s, evB);
    const id = a.store.createOwn(edited(3), 'square', 'Mine 1');
    evB.fire('technetile.slots'); // b hears about it
    expect(b.store.index().own.map(o => o.id)).toEqual([id]);
    let changed = 0;
    a.store.onExternalChange(() => changed++);
    b.store.remove(id);
    evA.fire('technetile.slots'); // a hears about the delete
    evA.fire(`technetile.slot.${id}`);
    expect(changed).toBe(2);
    expect(a.store.index().own).toEqual([]);
    expect(a.store.recipe(id)).toBeNull();
    a.store.setOpen('plain-triangle');
    expect(open(s).store.index().own).toEqual([]);
    expect(JSON.parse(s.getItem('technetile.slots')!).own).toEqual([]);
  });

  test('external change keeps our open id and drops cached entries', () => {
    const s = new FakeStorage();
    const { store, ev } = open(s);
    store.write('plain-square', edited(3));
    store.setOpen('plain-hexagon');
    s.setItem('technetile.slot.plain-square', JSON.stringify(edited(4)));
    ev.fire('technetile.slot.plain-square');
    expect(store.recipe('plain-square')).toEqual(edited(4));
    expect(store.index().open).toBe('plain-hexagon');
  });

  test('unparseable slot keeps its raw text', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', JSON.stringify({ version: 1, open: 'own-1', own: [{ id: 'own-1', name: null, auto: 'Mine 1', tab: 'square' }], nextOwn: 2 }));
    s.setItem('technetile.slot.own-1', '{not json');
    s.setItem(`technetile.slot.${starter.id}`, JSON.stringify({ version: 1 }));
    const { store, notices } = open(s);
    expect(store.recipe('own-1')).toBeNull();
    expect(store.broken('own-1')).toBe('bad payload');
    expect(store.broken(starter.id)).not.toBeNull();
    expect(store.recipe(starter.id)).toBeNull();
    store.setOpen('plain-square');
    store.rename('own-1', 'x');
    expect(s.getItem('technetile.slot.own-1')).toBe('{not json');
    const saved = store.remove('own-1');
    expect(saved).toMatchObject({ recipe: null, raw: '{not json' });
    expect(s.getItem('technetile.slot.own-1')).toBeNull();
    store.restore(saved);
    expect(s.getItem('technetile.slot.own-1')).toBe('{not json');
    expect(store.index().own.map(o => o.id)).toEqual(['own-1']);
    expect(notices.filter(n => n === 'slot own-1: bad payload')).toHaveLength(1);
  });

  test('unparseable slot is not in yours', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', JSON.stringify({ version: 1, open: 'own-1', own: [{ id: 'own-1', name: null, auto: 'Mine 1', tab: 'square' }, { id: 'own-2', name: null, auto: 'Mine 2', tab: 'square' }], nextOwn: 3 }));
    s.setItem('technetile.slot.own-1', '{not json');
    s.setItem('technetile.slot.own-2', JSON.stringify(edited(3)));
    s.setItem(`technetile.slot.${starter.id}`, 'nope');
    const { store } = open(s);
    expect([...store.yours()]).toEqual(['own-2']);
    expect(store.edited(starter.id)).toBe(false);
  });

  test('restore brings back a deleted parseable slot with its recipe', () => {
    const s = new FakeStorage();
    const { store } = open(s);
    const id = store.createOwn(edited(3), 'hexagon', 'Mine 1');
    store.rename(id, 'Cobalt');
    const saved = store.remove(id);
    expect(store.yours().has(id)).toBe(false);
    store.restore(saved);
    expect(store.recipe(id)).toEqual(edited(3));
    expect(open(s).store.index().own).toEqual([{ id, name: 'Cobalt', auto: 'Mine 1', tab: 'hexagon' }]);
    expect(store.createOwn(edited(4), 'square', 'Mine 2')).toBe('own-2');
  });

  test('migration: legacy recipe becomes Mine 1 and the old key goes only after the write', () => {
    const s = new FakeStorage();
    s.setItem('technetile.recipe', JSON.stringify(edited(3)));
    s.log = [];
    const { store } = open(s);
    expect(store.index().open).toBe('own-1');
    expect(store.index().own).toEqual([{ id: 'own-1', name: null, auto: 'Mine 1', tab: 'square' }]);
    expect(store.recipe('own-1')).toEqual(edited(3));
    expect(s.getItem('technetile.recipe')).toBeNull();
    const rm = s.log.indexOf('remove technetile.recipe');
    expect(rm).toBeGreaterThan(s.log.indexOf('set technetile.slots'));
    expect(rm).toBeGreaterThan(s.log.indexOf('set technetile.slot.own-1'));

    const f = new FakeStorage();
    f.setItem('technetile.recipe', JSON.stringify(edited(3)));
    f.failSet = true;
    const notices: string[] = [];
    migrateLegacy(asStorage(f), builtins, l => notices.push(l));
    expect(f.getItem('technetile.recipe')).not.toBeNull();
    expect(notices).toEqual(['autosave: full']);

    const g = new FakeStorage();
    g.setItem('technetile.recipe', '{oops');
    const o = open(g);
    expect(g.getItem('technetile.recipe')).toBe('{oops');
    expect(o.notices).toEqual(['autosave: bad payload']);
    expect(o.store.index().own).toEqual([]);
  });

  test('migration: a legacy recipe equal to a builtin opens it, no own slot', () => {
    const s = new FakeStorage();
    s.setItem('technetile.recipe', JSON.stringify(starter.recipe));
    const { store } = open(s);
    expect(store.index().open).toBe(starter.id);
    expect(store.index().own).toEqual([]);
    expect(s.getItem('technetile.recipe')).toBeNull();
    expect(s.getItem(`technetile.slot.${starter.id}`)).toBeNull();

    const p = new FakeStorage();
    p.setItem('technetile.recipe', JSON.stringify(GREY_CUBE));
    expect(open(p).store.index().open).toBe('plain-square');
  });

  test('migration: a legacy recipe present next to an existing index is still migrated, once', () => {
    const s = new FakeStorage();
    open(s).store.setOpen('plain-hexagon');
    s.setItem('technetile.recipe', JSON.stringify(edited(3)));
    const { store } = open(s);
    expect(store.index().own.map(o => o.id)).toEqual(['own-1']);
    expect(s.getItem('technetile.recipe')).toBeNull();
    expect(open(s).store.index().own).toHaveLength(1);
  });

  test('migration: recipe written but index write fails - the slot is open now and survives the next successful write', () => {
    const s = new FakeStorage();
    s.setItem('technetile.recipe', JSON.stringify(edited(3)));
    s.failKey = 'technetile.slots';
    const { store, notices } = open(s);
    expect(notices).toEqual(['autosave: full']);
    expect(store.index().open).toBe('own-1');
    expect(store.recipe('own-1')).toEqual(edited(3));
    expect(s.getItem('technetile.recipe')).not.toBeNull();
    s.failKey = null;
    store.setOpen('plain-hexagon');
    expect(open(s).store.index().own.map(o => o.id)).toEqual(['own-1']);
    expect(s.getItem('technetile.recipe')).toBeNull(); // the next start finds an own slot holding it and lets the key go
    expect(open(s).store.index().own).toHaveLength(1);
  });

  test('migration: a legacy key left behind by a failed index write is not migrated twice', () => {
    const s = new FakeStorage();
    s.setItem('technetile.recipe', JSON.stringify(edited(3)));
    s.failKey = 'technetile.slots';
    open(s);
    s.failKey = null;
    const again = open(s).store;
    expect(again.index().own.map(o => o.id)).toEqual(['own-1']);
    expect(s.getItem('technetile.recipe')).toBeNull();
  });

  test('a corrupt index keeps every own recipe reachable and createOwn never reuses an existing key', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', '{broken');
    s.setItem('technetile.slot.own-1', JSON.stringify(edited(3)));
    s.setItem('technetile.slot.own-4', JSON.stringify({ ...edited(4), geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, lattice: 'hexagon' } } }));
    s.setItem('technetile.slot.own-7', '{not json');
    const { store } = open(s);
    expect(store.index().own.map(o => [o.id, o.tab, o.auto])).toEqual([['own-1', 'square', 'Mine 1'], ['own-4', 'hexagon', 'Mine 2'], ['own-7', 'square', 'Mine 3']]);
    expect(store.index().nextOwn).toBe(8);
    const id = store.createOwn(edited(3), 'square', 'Mine 4');
    expect(id).toBe('own-8');
    expect(s.getItem('technetile.slot.own-1')).toBe(JSON.stringify(edited(3)));
    expect(s.getItem('technetile.slot.own-7')).toBe('{not json');
    expect(open(s).store.index().own.map(o => o.id)).toEqual(['own-1', 'own-4', 'own-7', 'own-8']);
  });

  test('a missing index with own recipe keys present keeps them reachable and createOwn never reuses an existing key', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slot.own-1', JSON.stringify(edited(3)));
    s.setItem('technetile.slot.own-2', JSON.stringify(edited(4)));
    const { store } = open(s);
    expect(store.index().own.map(o => o.id)).toEqual(['own-1', 'own-2']);
    expect([...store.yours()].sort()).toEqual(['own-1', 'own-2']);
    expect(store.createOwn(edited(3), 'square', 'x')).toBe('own-3');
    expect(store.recipe('own-1')).toEqual(edited(3));
    expect(store.recipe('own-2')).toEqual(edited(4));
  });

  const validIndex = (own: unknown[] = [], nextOwn = 1) => JSON.stringify({ version: 1, open: 'plain-square', own, nextOwn });

  test('a valid index that misses an own key on disk adopts it', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', validIndex());
    s.setItem('technetile.slot.own-3', JSON.stringify(edited(3)));
    const { store } = open(s);
    expect(store.index().own.map(o => [o.id, o.auto])).toEqual([['own-3', 'Mine 1']]);
    expect(store.index().nextOwn).toBe(4);
    expect(store.yours().has('own-3')).toBe(true);
  });

  test('migration: index write fails over a valid index - next start adopts own-1 and makes no duplicate', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', validIndex());
    s.setItem('technetile.recipe', JSON.stringify(edited(3)));
    s.failKey = 'technetile.slots';
    open(s);
    s.failKey = null;
    const { store } = open(s);
    expect(store.index().own.map(o => o.id)).toEqual(['own-1']);
    expect(s.getItem('technetile.slot.own-2')).toBeNull();
    expect(s.getItem('technetile.recipe')).toBeNull();
  });

  test('createOwn whose index write fails survives the next load', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', validIndex());
    const { store } = open(s);
    s.failKey = 'technetile.slots';
    const id = store.createOwn(edited(3), 'hexagon', 'Mine 1');
    s.failKey = null;
    const next = open(s).store;
    expect(next.index().own).toEqual([{ id, name: null, auto: 'Mine 1', tab: 'square' }]);
    expect(next.recipe(id)).toEqual(edited(3));
  });

  test("a storage event keeps this tab's own slot whose index write failed", () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', validIndex());
    const { store, ev } = open(s);
    s.failKey = 'technetile.slots';
    const id = store.createOwn(edited(3), 'hexagon', 'Mine 1');
    s.failKey = null;
    ev.fire('technetile.slots');
    expect(store.index().own).toEqual([{ id, name: null, auto: 'Mine 1', tab: 'hexagon' }]);
  });

  test('a delete in another tab reaches this tab even when the index event comes before the key removal', () => {
    const s = new FakeStorage();
    const evA = new FakeEvents(), evB = new FakeEvents();
    const a = open(s, evA).store, b = open(s, evB).store;
    const id = a.createOwn(edited(3), 'square', 'Mine 1');
    evB.fire('technetile.slots');
    expect(b.index().own.map(o => o.id)).toEqual([id]);
    const key = `technetile.slot.${id}`;
    const raw = s.getItem(key)!;
    a.remove(id);
    s.setItem(key, raw); // as B sees it: the index write landed, the key removal not yet
    evB.fire('technetile.slots');
    expect(b.index().own.map(o => o.id)).toEqual([id]);
    s.removeItem(key);
    evB.fire(key);
    expect(b.index().own).toEqual([]);
    b.setOpen('plain-hexagon');
    expect(open(s).store.index().own).toEqual([]);
  });

  test('restore of a broken slot on full storage keeps its raw text', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', JSON.stringify({ version: 1, open: 'plain-square', own: [{ id: 'own-1', name: null, auto: 'Mine 1', tab: 'square' }], nextOwn: 2 }));
    s.setItem('technetile.slot.own-1', '{not json');
    const { store } = open(s);
    const saved = store.remove('own-1');
    s.failSet = true;
    store.restore(saved);
    expect(store.broken('own-1')).toBe('bad payload');
    expect(store.remove('own-1').raw).toBe('{not json');
  });

  test('storage unavailable: everything works in memory', () => {
    const notices: string[] = [];
    const store = createSlotStore(null, builtins, l => notices.push(l), new FakeEvents());
    store.write('plain-square', edited(3));
    const id = store.createOwn(edited(4), 'square', 'Mine 1');
    store.setOpen(id);
    store.rename(id, 'Z');
    expect(store.recipe('plain-square')).toEqual(edited(3));
    expect(store.recipe(id)).toEqual(edited(4));
    expect(store.index().open).toBe(id);
    const saved = store.remove(id);
    store.restore(saved);
    expect(store.recipe(id)).toEqual(edited(4));
    expect(notices).toEqual(['autosave: off']);
  });

  test('quota exceeded on write: one notice, the in-memory value still updates', () => {
    const s = new FakeStorage();
    const { store, notices } = open(s);
    s.failSet = true;
    store.write('plain-square', edited(3));
    store.write('plain-square', edited(4));
    store.setOpen('plain-hexagon');
    expect(store.recipe('plain-square')).toEqual(edited(4));
    expect(store.index().open).toBe('plain-hexagon');
    expect(notices).toEqual(['autosave: full']);
    expect(s.getItem('technetile.slot.plain-square')).toBeNull();
  });

  test('a bad index is backed up before it is overwritten', () => {
    const s = new FakeStorage();
    s.setItem('technetile.slots', '{broken');
    const { store, notices } = open(s);
    expect(notices).toEqual(['slots: bad payload']);
    expect(s.getItem('technetile.slots')).toBe('{broken');
    store.setOpen('plain-hexagon');
    expect(s.getItem('technetile.slots.bad')).toBe('{broken');
    expect(JSON.parse(s.getItem('technetile.slots')!).open).toBe('plain-hexagon');
  });
});
