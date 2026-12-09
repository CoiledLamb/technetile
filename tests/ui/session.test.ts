import { describe, expect, test } from 'vitest';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { MARBLE_DEFAULT } from '../../src/editor/material';
import { builtinSlots, plainRecipe, type BuiltinSlot } from '../../src/editor/slots';
import { createSlotStore, SLOT_PREFIX } from '../../src/ui/slotStore';
import { createSession } from '../../src/ui/session';

class FakeStorage {
  m = new Map<string, string>();
  get length(): number { return this.m.size; }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.m.set(k, v); }
  removeItem(k: string): void { this.m.delete(k); }
}

const starterRecipe: Recipe = { ...GREY_CUBE, snapDensity: 4 };
const builtins: BuiltinSlot[] = [
  ...builtinSlots([]),
  { id: 'starter.json', kind: 'builtin', name: 'Starter', tab: 'square', recipe: starterRecipe },
];
const withDensity = (r: Recipe, n: 2 | 3 | 4): Recipe => ({ ...r, snapDensity: n });

function setup() {
  const storage = new FakeStorage();
  const store = createSlotStore(storage as unknown as Storage, builtins, () => {}, { addEventListener() {} });
  return { store, session: createSession(store, builtins) };
}

describe('session', () => {
  test('each slot keeps its own history; undo never crosses slots', () => {
    const { session } = setup();
    expect(session.openId()).toBe('plain-square');
    const a = withDensity(plainRecipe('square'), 3);
    session.history().commit(a);
    expect(session.open('plain-square')).toBe(false);
    expect(session.open('plain-triangle')).toBe(true);
    expect(session.history().canUndo()).toBe(false);
    session.history().commit(withDensity(plainRecipe('triangle'), 3));
    session.open('plain-square');
    expect(session.history().present()).toBe(a);
    session.history().undo();
    expect(session.history().canUndo()).toBe(false);
    session.open('plain-triangle');
    expect(session.history().canUndo()).toBe(true);
  });

  test('opening a built-in carries the material over; own slots keep theirs; no history entry', () => {
    const { session } = setup();
    const green = { ...MARBLE_DEFAULT, swirl: 0.5 };
    session.open('starter.json', green);
    expect(session.history().present().material).toEqual(green);
    expect(session.history().canUndo()).toBe(false);
    session.open('plain-triangle', null);
    expect('material' in session.history().present()).toBe(false);
    const own = session.saveAsNew();
    session.history().commit({ ...session.history().present(), material: MARBLE_DEFAULT });
    session.open('plain-square', green);
    session.open(own, green);
    expect(session.history().present().material).toEqual(MARBLE_DEFAULT);
    // A built-in with history of its own this session is left alone.
    session.open('plain-square');
    session.history().commit(withDensity(session.history().present(), 3));
    session.open('plain-triangle', null);
    session.open('plain-square', MARBLE_DEFAULT);
    expect(session.history().present().material).toEqual(green);
  });

  test('saveAsNew copies the recipe and names it after its source', () => {
    const { session, store } = setup();
    session.open('starter.json');
    const r = withDensity(starterRecipe, 3);
    session.history().commit(r);
    const id = session.saveAsNew();
    expect(session.openId()).toBe(id);
    expect(store.index().open).toBe(id);
    expect(store.index().own.find(o => o.id === id)?.auto).toBe('Starter 2');
    expect(session.history().present()).toEqual(r);
    expect(session.history().canUndo()).toBe(false);
    expect(session.saveAsNew()).not.toBe(id);
    expect(store.index().own.map(o => o.auto)).toEqual(['Starter 2', 'Starter 2 2']);
  });

  test('the first change to a built-in copies it and lands the edit in the copy', () => {
    const { session, store } = setup();
    session.open('starter.json');
    expect(session.forkForEdit()).toBe(true);
    const id = session.openId();
    expect(id).toBe('own-1');
    expect(store.index().open).toBe(id);
    expect(store.index().own[0]).toMatchObject({ id, auto: 'Starter 2', tab: 'square' });
    const r = withDensity(starterRecipe, 3);
    session.history().commit(r);
    expect(store.recipe('starter.json')).toEqual(starterRecipe);
    expect(session.history().undo()).toEqual(starterRecipe);
    expect(session.history().undo()).toBeNull();
    session.open('starter.json');
    expect(session.history().present()).toEqual(starterRecipe);
  });

  test('a plain copies too', () => {
    const { session, store } = setup();
    session.open('plain-triangle');
    expect(session.forkForEdit()).toBe(true);
    expect(store.index().own[0]).toMatchObject({ tab: 'triangle' });
    expect(session.history().present()).toEqual(plainRecipe('triangle'));
    expect(store.index().own[0].auto).toMatch(/ 2$/);
  });

  test('own presets edit in place', () => {
    const { session, store } = setup();
    const id = session.saveAsNew();
    expect(session.forkForEdit()).toBe(false);
    expect(session.openId()).toBe(id);
    expect(store.index().own).toHaveLength(1);
  });

  test('a gesture carries into the copy as one undo step', () => {
    const { session } = setup();
    session.open('starter.json');
    const old = session.history();
    old.begin();
    expect(session.forkForEdit()).toBe(true);
    expect(old.gesturing()).toBe(false);
    const h = session.history();
    expect(h).not.toBe(old);
    expect(h.gesturing()).toBe(true);
    h.commit(withDensity(starterRecipe, 3));
    h.commit(withDensity(starterRecipe, 2));
    h.end();
    expect(h.undo()).toEqual(starterRecipe);
    expect(h.undo()).toBeNull();
  });

  test('leaving an unchanged copy deletes it; a changed copy stays', () => {
    const { session, store } = setup();
    session.open('starter.json');
    session.forkForEdit();
    const a = session.openId();
    session.open('plain-square');
    expect(store.index().own).toEqual([]);
    expect(session.canUndoRemove()).toBe(false);
    expect(store.recipe(a)).toBeNull();

    session.open('starter.json');
    session.forkForEdit();
    const b = session.openId();
    session.history().commit(withDensity(starterRecipe, 3));
    session.history().undo(); // back to the source's recipe: unchanged again
    session.history().redo();
    session.open('plain-square');
    expect(store.index().own.map(o => o.id)).toEqual([b]);
  });

  test("leaving an unchanged copy keeps another tab's edits to it", () => {
    const storage = new FakeStorage();
    const bus = () => {
      const cbs: ((e: { key: string | null }) => void)[] = [];
      return { addEventListener: (_t: 'storage', cb: (e: { key: string | null }) => void) => { cbs.push(cb); }, fire: (key: string | null) => cbs.forEach(c => c({ key })) };
    };
    const ea = bus(), eb = bus();
    const A = createSlotStore(storage as unknown as Storage, builtins, () => {}, ea);
    const sa = createSession(A, builtins);
    sa.forkForEdit();
    const c = sa.openId();
    sa.history().commit(withDensity(plainRecipe('square'), 4));
    A.write(c, sa.history().present());
    sa.history().undo();
    A.write(c, sa.history().present()); // tab A: back at the source
    const B = createSlotStore(storage as unknown as Storage, builtins, () => {}, eb);
    const sb = createSession(B, builtins);
    sb.open(c);
    const bEdit = withDensity(plainRecipe('square'), 3);
    sb.history().commit(bEdit);
    B.write(c, bEdit); // tab B edits and autosaves
    ea.fire(SLOT_PREFIX + c);
    sa.open('plain-triangle');
    expect(storage.getItem(SLOT_PREFIX + c)).toBe(JSON.stringify(bEdit));
    expect(A.index().own.map(o => o.id)).toEqual([c]);
  });

  test('leaving an unchanged copy keeps a stored entry it cannot read', () => {
    const storage = new FakeStorage();
    const cbs: ((e: { key: string | null }) => void)[] = [];
    const A = createSlotStore(storage as unknown as Storage, builtins, () => {}, { addEventListener: (_t, cb) => { cbs.push(cb); } });
    const sa = createSession(A, builtins);
    sa.forkForEdit();
    const c = sa.openId();
    const raw = JSON.stringify({ version: 2, from: 'a newer deploy' });
    storage.setItem(SLOT_PREFIX + c, raw);
    cbs.forEach(f => f({ key: SLOT_PREFIX + c }));
    expect(A.broken(c)).not.toBeNull();
    expect(sa.discardIfUnchanged()).toBe(false);
    sa.open('plain-triangle');
    expect(storage.getItem(SLOT_PREFIX + c)).toBe(raw);
    expect(A.index().own.map(o => o.id)).toEqual([c]);
  });

  test('a copy renamed in another tab is kept when left unchanged', () => {
    const storage = new FakeStorage();
    const cbs: ((e: { key: string | null }) => void)[] = [];
    const A = createSlotStore(storage as unknown as Storage, builtins, () => {}, { addEventListener: (_t, cb) => { cbs.push(cb); } });
    const sa = createSession(A, builtins);
    sa.forkForEdit();
    const c = sa.openId();
    const B = createSlotStore(storage as unknown as Storage, builtins, () => {}, { addEventListener() {} });
    B.rename(c, 'Named elsewhere');
    cbs.forEach(f => f({ key: 'technetile.slots' }));
    expect(sa.discardIfUnchanged()).toBe(false);
    sa.open('plain-triangle');
    expect(A.index().own.map(o => o.id)).toEqual([c]);
  });

  test('a renamed edit copy is kept when left unchanged', () => {
    const { session, store } = setup();
    session.forkForEdit();
    const id = session.openId();
    session.rename('Kept');
    expect(session.discardIfUnchanged()).toBe(false);
    session.open('plain-triangle');
    expect(store.index().own.map(o => o.id)).toEqual([id]);
  });

  test('a save-as-new copy stays even when unchanged', () => {
    const { session, store } = setup();
    session.open('starter.json');
    const id = session.saveAsNew();
    expect(session.discardIfUnchanged()).toBe(false);
    session.open('plain-square');
    expect(store.index().own.map(o => o.id)).toEqual([id]);
  });

  test('saving an unchanged edit copy as new keeps the new one', () => {
    const { session, store } = setup();
    session.open('starter.json');
    session.forkForEdit();
    const saved = session.saveAsNew();
    expect(store.index().own.map(o => o.id)).toEqual([saved]);
    expect(session.openId()).toBe(saved);
  });

  test('discardIfUnchanged deletes only an unchanged edit copy and keeps the open id', () => {
    const { session, store } = setup();
    expect(session.discardIfUnchanged()).toBe(false); // a built-in
    session.open('starter.json');
    session.forkForEdit();
    const id = session.openId();
    session.history().commit(withDensity(starterRecipe, 3));
    expect(session.discardIfUnchanged()).toBe(false);
    session.history().undo();
    expect(session.discardIfUnchanged()).toBe(true);
    expect(session.openId()).toBe(id);
    expect(store.index().own).toEqual([]);
    expect(session.canUndoRemove()).toBe(false);
    expect(session.discardIfUnchanged()).toBe(false);
  });

  test('remove opens the plain of its tab and undoRemove restores id, name and recipe', () => {
    const { session, store } = setup();
    session.open('plain-triangle');
    session.history().commit(withDensity(plainRecipe('triangle'), 3));
    const id = session.saveAsNew();
    session.rename('Mine!');
    session.history().commit(withDensity(plainRecipe('triangle'), 4));
    store.write(id, session.history().present());
    expect(session.remove()).toBe('plain-triangle');
    expect(session.openId()).toBe('plain-triangle');
    expect(store.index().open).toBe('plain-triangle');
    expect(store.index().own).toEqual([]);
    expect(session.undoRemove()).toBe(true);
    expect(session.openId()).toBe(id);
    expect(store.index().own[0]).toMatchObject({ id, name: 'Mine!' });
    expect(store.recipe(id)).toEqual(withDensity(plainRecipe('triangle'), 4));
    expect(session.history().canUndo()).toBe(true);
    expect(session.undoRemove()).toBe(false);
  });

  test('a commit after remove disables undoRemove', () => {
    const { session, store } = setup();
    const id = session.saveAsNew();
    session.remove();
    session.noteCommit();
    expect(session.undoRemove()).toBe(false);
    expect(store.index().own).toEqual([]);
    expect(id).toBe('own-1');
  });

  test('rename on a builtin does nothing', () => {
    const { session, store } = setup();
    session.rename('x');
    expect(store.index().own).toEqual([]);
    expect(session.remove()).toBe('plain-square');
    session.saveAsNew();
    session.rename('Named');
    expect(store.index().own[0].name).toBe('Named');
  });
});

describe('canUndoRemove', () => {
  test('is true after a remove until anything commits, and after undoRemove it is false', () => {
    const { session } = setup();
    expect(session.canUndoRemove()).toBe(false);
    session.history().commit(withDensity(plainRecipe('square'), 3));
    session.saveAsNew();
    session.remove();
    expect(session.canUndoRemove()).toBe(true);
    session.noteCommit();
    expect(session.canUndoRemove()).toBe(false);
    session.saveAsNew();
    session.remove();
    expect(session.canUndoRemove()).toBe(true);
    expect(session.undoRemove()).toBe(true);
    expect(session.canUndoRemove()).toBe(false);
  });
});
