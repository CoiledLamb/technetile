import { describe, expect, test } from 'vitest';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { builtinSlots, plainRecipe, type BuiltinSlot } from '../../src/editor/slots';
import { createSlotStore } from '../../src/ui/slotStore';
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

  test('reset commits the default and undo brings the edit back', () => {
    const { session } = setup();
    session.open('starter.json');
    const r = withDensity(starterRecipe, 3);
    session.history().commit(r);
    expect(session.reset()).toBe(true);
    expect(session.history().present()).toEqual(starterRecipe);
    session.history().undo();
    expect(session.history().present()).toEqual(r);
    const own = session.saveAsNew();
    expect(session.openId()).toBe(own);
    expect(session.reset()).toBe(false);
    expect(session.history().present()).toEqual(r);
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
