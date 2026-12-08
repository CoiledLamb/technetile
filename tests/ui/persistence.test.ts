import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { builtinSlots, plainRecipe } from '../../src/editor/slots';
import { encodeRecipe } from '../../src/ui/hashCodec';
import { createPersistence, loadInitial, onPageHide, SAVE_DEBOUNCE_MS } from '../../src/ui/persistence';
import { createSession } from '../../src/ui/session';
import { createSlotStore, INDEX_KEY, LEGACY_KEY, SLOT_PREFIX } from '../../src/ui/slotStore';

class FakeStorage {
  m = new Map<string, string>();
  get length(): number { return this.m.size; }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.m.set(k, v); }
  removeItem(k: string): void { this.m.delete(k); }
}

const builtins = builtinSlots([]);
const withDensity = (r: Recipe, n: 2 | 3 | 4): Recipe => ({ ...r, snapDensity: n });
const shared = withDensity(GREY_CUBE, 4);
const noEvents = { addEventListener() {} };

let replaceState: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  replaceState = vi.fn();
  vi.stubGlobal('window', { history: { replaceState } });
});
afterEach(async () => { await settle(); vi.useRealTimers(); vi.unstubAllGlobals(); }); // a hash encoding may still be in flight

/** Real encoding runs on streams, not timers: let it settle. */
const realSetTimeout = globalThis.setTimeout; // captured before the fake timers replace it
async function settle(): Promise<void> { await new Promise<void>(r => realSetTimeout(r, 30)); }

async function boot(storage: FakeStorage, hash = '', tab = new FakeStorage()) {
  vi.stubGlobal('location', { hash });
  const notices: string[] = [];
  const store = createSlotStore(storage as unknown as Storage, builtins, n => notices.push(n), noEvents);
  const session = createSession(store, builtins);
  const loaded = await loadInitial(store, session, builtins, tab as unknown as Storage);
  notices.push(...loaded.notices);
  const persistence = createPersistence(store, session, tab as unknown as Storage);
  return { store, session, persistence, notices, loaded };
}

describe('persistence', () => {
  test('startup with a link creates Shared 1 once; a reload with the same hash reopens it', async () => {
    const storage = new FakeStorage();
    const hash = '#' + await encodeRecipe(withDensity(GREY_CUBE, 3));
    const a = await boot(storage, hash);
    const id = a.session.openId();
    expect(a.store.index().own.map(o => o.auto)).toEqual(['Shared 1']);
    expect(id).toBe(a.store.index().own[0].id);
    expect(a.session.history().present().snapDensity).toBe(3);

    const b = await boot(storage, hash);
    expect(b.store.index().own).toHaveLength(1);
    expect(b.session.openId()).toBe(id);
  });

  test('startup migrates the legacy autosave', async () => {
    const storage = new FakeStorage();
    storage.setItem(LEGACY_KEY, JSON.stringify(shared));
    const a = await boot(storage);
    expect(a.store.index().own.map(o => o.auto)).toEqual(['Mine 1']);
    expect(a.session.openId()).toBe(a.store.index().own[0].id);
    expect(a.session.history().present()).toEqual(shared);
    expect(storage.getItem(LEGACY_KEY)).toBeNull();
  });

  test('autosave writes the open slot after 400 ms', async () => {
    const storage = new FakeStorage();
    const a = await boot(storage);
    a.session.forkForEdit();
    const id = a.session.openId();
    const next = withDensity(plainRecipe('square'), 3);
    a.session.history().commit(next);
    a.persistence.changed();
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS - 1);
    expect(JSON.parse(storage.getItem(SLOT_PREFIX + id)!)).toEqual(plainRecipe('square')); // still the copy as made
    vi.advanceTimersByTime(1);
    expect(JSON.parse(storage.getItem(SLOT_PREFIX + id)!)).toEqual(next);
    await settle();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '#' + await encodeRecipe(next));
  });

  test('opening a slot updates the hash at once', async () => {
    const storage = new FakeStorage();
    const a = await boot(storage);
    a.session.open('plain-triangle');
    a.persistence.opened();
    await settle();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '#' + await encodeRecipe(plainRecipe('triangle')));
    expect(JSON.parse(storage.getItem(INDEX_KEY)!).open).toBe('plain-triangle');
  });

  test('flush writes the old slot before switching', async () => {
    const storage = new FakeStorage();
    const a = await boot(storage);
    a.session.forkForEdit();
    const id = a.session.openId();
    const next = withDensity(plainRecipe('square'), 4);
    a.session.history().commit(next);
    a.persistence.changed();
    a.persistence.flush();
    expect(JSON.parse(storage.getItem(SLOT_PREFIX + id)!)).toEqual(next);
    a.session.open('plain-hexagon');
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS * 2);
    expect(storage.getItem(SLOT_PREFIX + 'plain-hexagon')).toBeNull(); // opening never writes
  });

  test('a reload right after an edit reopens the edited slot, not a stale-link copy', async () => {
    const storage = new FakeStorage(), tab = new FakeStorage();
    const hash = '#' + await encodeRecipe(withDensity(GREY_CUBE, 3));
    const a = await boot(storage, hash, tab);
    const id = a.session.openId();
    const edited = withDensity(GREY_CUBE, 2);
    a.session.history().commit(edited);
    a.persistence.changed();
    a.persistence.flush(); // the page goes away before the new hash is encoded: the URL still holds `hash`
    const b = await boot(storage, hash, tab);
    expect(b.store.index().own).toHaveLength(1);
    expect(b.session.openId()).toBe(id);
    expect(b.session.history().present()).toEqual(edited);
  });

  test('the first edit of a built-in autosaves the copy and never writes the built-in', async () => {
    const storage = new FakeStorage();
    const a = await boot(storage);
    expect(a.session.forkForEdit()).toBe(true);
    const id = a.session.openId();
    const next = withDensity(plainRecipe('square'), 3);
    a.session.history().commit(next);
    a.persistence.changed();
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    expect(storage.getItem(SLOT_PREFIX + 'plain-square')).toBeNull();
    expect(JSON.parse(storage.getItem(SLOT_PREFIX + id)!)).toEqual(next);
  });

  test('an unchanged copy left after a flushed write leaves no key, and a reload falls back', async () => {
    const storage = new FakeStorage(), tab = new FakeStorage();
    const a = await boot(storage, '', tab);
    a.session.forkForEdit();
    const id = a.session.openId();
    a.persistence.opened();
    a.persistence.changed(); // a pending write of the unchanged copy
    a.persistence.flush();
    expect(storage.getItem(SLOT_PREFIX + id)).not.toBeNull();
    expect(a.session.discardIfUnchanged()).toBe(true);
    expect(storage.getItem(SLOT_PREFIX + id)).toBeNull();
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS * 2);
    expect(storage.getItem(SLOT_PREFIX + id)).toBeNull();
    await settle();
    const hash = tab.getItem('technetile.reload');
    expect(hash).toContain(id);
    const b = await boot(storage, JSON.parse(hash!).hash, tab);
    expect(b.session.openId()).not.toBe(id);
    expect(b.store.index().own.some(o => o.id === id)).toBe(false);
  });

  test('a pagehide into the back/forward cache keeps the open copy', async () => {
    const storage = new FakeStorage();
    const a = await boot(storage);
    a.session.forkForEdit();
    const id = a.session.openId();
    onPageHide({ persisted: true }, a.persistence, a.session);
    expect(a.session.openId()).toBe(id);
    expect(a.store.index().own.map(o => o.id)).toEqual([id]);
    onPageHide({ persisted: false }, a.persistence, a.session);
    expect(a.store.index().own).toEqual([]);
  });

  test('opening a slot and reloading at once opens that slot', async () => {
    const storage = new FakeStorage(), tab = new FakeStorage();
    const hash = '#' + await encodeRecipe(withDensity(GREY_CUBE, 3));
    const a = await boot(storage, hash, tab);
    a.persistence.flush();
    a.session.open('plain-triangle');
    a.persistence.opened();
    const b = await boot(storage, hash, tab);
    expect(b.session.openId()).toBe('plain-triangle');
    expect(b.store.index().own).toHaveLength(1);
  });

  test('a link pasted into a fresh tab still resolves as a link', async () => {
    const storage = new FakeStorage();
    const hash = '#' + await encodeRecipe(withDensity(GREY_CUBE, 3));
    await boot(storage, hash, new FakeStorage());
    const b = await boot(storage, hash, new FakeStorage());
    expect(b.store.index().own).toHaveLength(1); // matched the slot it created, no second copy
  });

  test('a link pasted into an open tab opens on reload', async () => {
    const storage = new FakeStorage(), tab = new FakeStorage();
    const a = await boot(storage, '', tab);
    a.persistence.opened();
    await settle();
    const pasted = '#' + await encodeRecipe(withDensity(GREY_CUBE, 3)); // a fragment-only navigation: no reload, no listener
    vi.stubGlobal('location', { hash: pasted });
    a.persistence.flush(); // pagehide on F5
    const b = await boot(storage, pasted, tab);
    expect(b.store.index().own.map(o => o.auto)).toEqual(['Shared 1']);
    expect(b.session.openId()).toBe(b.store.index().own[0].id);
    expect(b.session.history().present().snapDensity).toBe(3);
  });

  test('a link that fails to decode is reported and left in the URL', async () => {
    const b = await boot(new FakeStorage(), '#r=!!!');
    expect(b.loaded.linkFailed).toBe(true);
    expect(b.notices[0]).toMatch(/^#r:/);
    expect((await boot(new FakeStorage(), '')).loaded.linkFailed).toBe(false);
  });

  test('a change in one slot is written to that slot even if another opened before the timer', async () => {
    const storage = new FakeStorage();
    const a = await boot(storage);
    a.session.forkForEdit();
    const id = a.session.openId();
    const next = withDensity(plainRecipe('square'), 4);
    a.session.history().commit(next);
    a.persistence.changed();
    a.session.open('plain-triangle');
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS);
    expect(JSON.parse(storage.getItem(SLOT_PREFIX + id)!)).toEqual(next);
    expect(storage.getItem(SLOT_PREFIX + 'plain-triangle')).toBeNull();
  });
});
