// Slot storage: the index (`technetile.slots`) and one recipe per edited built-in or own slot
// (`technetile.slot.<id>`). Guards the user's work: a stored entry is only replaced by an edit to
// that slot, an unparseable entry keeps its raw text, the old single autosave is removed only after
// its replacement is written, and a full or missing storage degrades to memory with one notice.

import { parseRecipe, sameRecipe, type Recipe } from '../editor/recipe';
import {
  autoName, emptyIndex, isYours, mergeIndex,
  type BuiltinSlot, type OwnSlot, type SlotId, type SlotIndex, type Tab,
} from '../editor/slots';

export const INDEX_KEY = 'technetile.slots';
export const SLOT_PREFIX = 'technetile.slot.';
export const LEGACY_KEY = 'technetile.recipe';
const BAD_INDEX_KEY = 'technetile.slots.bad';

export interface SavedSlot { slot: OwnSlot; recipe: Recipe | null; raw: string | null }
export interface SlotEvents { addEventListener(type: 'storage', cb: (e: { key: string | null }) => void): void }

export interface SlotStore {
  index(): SlotIndex;
  /** Stored, else the built-in default; null for an unparseable stored slot (or an unknown id). */
  recipe(id: SlotId): Recipe | null;
  /** The parse error of an unparseable stored slot. */
  broken(id: SlotId): string | null;
  edited(id: SlotId): boolean;
  yours(): Set<SlotId>;
  /** Drops the stored entry when `r` equals a built-in's default. */
  write(id: SlotId, r: Recipe): void;
  setOpen(id: SlotId): void;
  createOwn(r: Recipe, tab: Tab, auto: string): SlotId;
  rename(id: SlotId, name: string | null): void;
  remove(id: SlotId): SavedSlot;
  restore(saved: SavedSlot): void;
  /** Another tab wrote. */
  onExternalChange(cb: () => void): void;
}

type Entry = { raw: string; recipe: Recipe; error: null } | { raw: string; recipe: null; error: string };
type DiskIndex = { index: SlotIndex } | { bad: string } | null;

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const TABS = ['square', 'triangle', 'hexagon'];

function parseIndex(raw: string): SlotIndex | null {
  try {
    const j: unknown = JSON.parse(raw);
    if (!isObj(j) || j.version !== 1 || typeof j.open !== 'string' || !Array.isArray(j.own)) return null;
    if (typeof j.nextOwn !== 'number' || !Number.isInteger(j.nextOwn) || j.nextOwn < 1) return null;
    const own: OwnSlot[] = [];
    for (const o of j.own as unknown[]) {
      if (!isObj(o) || typeof o.id !== 'string' || !/^own-\d+$/.test(o.id) || typeof o.auto !== 'string'
        || (o.name !== null && typeof o.name !== 'string') || typeof o.tab !== 'string' || !TABS.includes(o.tab)) return null;
      own.push({ id: o.id, name: o.name, auto: o.auto, tab: o.tab as Tab });
    }
    return { version: 1, open: j.open, own, nextOwn: j.nextOwn };
  } catch { return null; }
}

function readDiskIndex(storage: Storage): DiskIndex {
  let raw: string | null;
  try { raw = storage.getItem(INDEX_KEY); } catch { return null; }
  if (raw === null) return null;
  const index = parseIndex(raw);
  return index ? { index } : { bad: raw };
}

/** The old single autosave becomes own slot "Mine 1" (or opens the equal built-in/plain). The old key
 *  goes only after the new entries are written; an unparseable one is left untouched. */
export function migrateLegacy(storage: Storage, builtins: BuiltinSlot[], onNotice: (line: string) => void = () => {}): void {
  let raw: string | null;
  try {
    if (storage.getItem(INDEX_KEY) !== null) return;
    raw = storage.getItem(LEGACY_KEY);
  } catch { return; }
  if (raw === null) return;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { onNotice('autosave: bad payload'); return; }
  const parsed = parseRecipe(json);
  if ('error' in parsed) { onNotice(`autosave: ${parsed.error}`); return; }
  const r = parsed.recipe;
  const same = builtins.find(b => sameRecipe(b.recipe, r));
  try {
    if (same) {
      storage.setItem(INDEX_KEY, JSON.stringify({ ...emptyIndex(), open: same.id }));
    } else {
      storage.setItem(`${SLOT_PREFIX}own-1`, JSON.stringify(r));
      const own: OwnSlot = { id: 'own-1', name: null, auto: autoName('Mine', [], 'migrated'), tab: r.geometry.skeleton.lattice };
      storage.setItem(INDEX_KEY, JSON.stringify({ version: 1, open: 'own-1', own: [own], nextOwn: 2 } satisfies SlotIndex));
    }
    storage.removeItem(LEGACY_KEY);
  } catch { onNotice('autosave: full'); }
}

export function createSlotStore(
  storage: Storage | null,
  builtins: BuiltinSlot[],
  onNotice: (line: string) => void,
  events: SlotEvents | undefined = typeof window !== 'undefined' ? window : undefined,
): SlotStore {
  const told = new Set<string>();
  const notice = (line: string): void => { if (!told.has(line)) { told.add(line); onNotice(line); } };
  const byId = new Map(builtins.map(b => [b.id, b]));
  const cache = new Map<SlotId, Entry | null>(); // null: known to be absent
  const listeners: (() => void)[] = [];
  let deleted = new Set<SlotId>();

  if (storage === null) notice('autosave: off');
  else migrateLegacy(storage, builtins, notice);

  let idx = emptyIndex();
  if (storage !== null) {
    const d = readDiskIndex(storage);
    if (d && 'index' in d) idx = d.index;
    else if (d) notice('slots: bad payload');
  }

  function entry(id: SlotId): Entry | null {
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    let raw: string | null = null;
    if (storage) { try { raw = storage.getItem(SLOT_PREFIX + id); } catch { raw = null; } }
    let e: Entry | null = null;
    if (raw !== null) {
      let error: string | null = null;
      let recipe: Recipe | null = null;
      try {
        const p = parseRecipe(JSON.parse(raw));
        if ('recipe' in p) recipe = p.recipe; else error = p.error;
      } catch { error = 'bad payload'; }
      e = recipe ? { raw, recipe, error: null } : { raw, recipe: null, error: error ?? 'bad payload' };
      if (e.error !== null) notice(`slot ${id}: ${e.error}`);
    }
    cache.set(id, e);
    return e;
  }

  function put(key: string, value: string): void {
    if (!storage) return;
    try { storage.setItem(key, value); } catch { notice('autosave: full'); }
  }
  function drop(key: string): void {
    if (!storage) return;
    try { storage.removeItem(key); } catch { notice('autosave: full'); }
  }

  /** Re-read the index on disk, merge ours into it, write the result. Memory is updated even if the write fails. */
  function commit(next: SlotIndex): SlotIndex {
    if (!storage) { idx = next; return idx; }
    const d = readDiskIndex(storage);
    let merged = next;
    if (d && 'index' in d) merged = mergeIndex(d.index, next, deleted);
    else if (d) { // never overwrite an unreadable index without keeping its text
      try { if (storage.getItem(BAD_INDEX_KEY) === null) storage.setItem(BAD_INDEX_KEY, d.bad); } catch { notice('autosave: full'); }
    }
    idx = merged;
    put(INDEX_KEY, JSON.stringify(merged));
    return idx;
  }

  /** The index as it would be if written now: disk merged with ours, for numbering. */
  function fresh(): SlotIndex {
    if (!storage) return idx;
    const d = readDiskIndex(storage);
    return d && 'index' in d ? mergeIndex(d.index, idx, deleted) : idx;
  }

  events?.addEventListener('storage', e => {
    if (e.key === null) cache.clear();
    else if (e.key.startsWith(SLOT_PREFIX)) cache.delete(e.key.slice(SLOT_PREFIX.length));
    if (e.key === null || e.key === INDEX_KEY) {
      if (storage) {
        const d = readDiskIndex(storage);
        if (d === null) idx = { ...emptyIndex(), open: idx.open, nextOwn: idx.nextOwn };
        else if ('index' in d) idx = mergeIndex(d.index, { ...emptyIndex(), open: idx.open, nextOwn: idx.nextOwn }, new Set());
        deleted = new Set();
      }
    } else if (!e.key.startsWith(SLOT_PREFIX)) return;
    for (const cb of listeners) cb();
  });

  const ownSlot = (id: SlotId): OwnSlot | undefined => idx.own.find(o => o.id === id);

  const store: SlotStore = {
    index: () => idx,
    recipe(id) {
      const e = entry(id);
      if (e) return e.recipe;
      return byId.get(id)?.recipe ?? null;
    },
    broken: id => entry(id)?.error ?? null,
    edited(id) {
      if (ownSlot(id)) return entry(id)?.recipe != null;
      const b = byId.get(id), e = entry(id);
      return b !== undefined && e?.recipe != null && !sameRecipe(e.recipe, b.recipe);
    },
    yours() {
      const stored = new Map<SlotId, Recipe>();
      for (const id of [...idx.own.map(o => o.id), ...builtins.map(b => b.id)]) {
        const r = entry(id)?.recipe;
        if (r) stored.set(id, r);
      }
      const out = new Set<SlotId>();
      for (const id of [...idx.own.map(o => o.id), ...builtins.map(b => b.id)]) {
        if (isYours(id, idx, stored, builtins) && stored.has(id)) out.add(id);
      }
      return out;
    },
    write(id, r) {
      const b = byId.get(id);
      if (b && sameRecipe(r, b.recipe)) { cache.set(id, null); drop(SLOT_PREFIX + id); return; }
      const raw = JSON.stringify(r);
      cache.set(id, { raw, recipe: r, error: null });
      put(SLOT_PREFIX + id, raw);
    },
    setOpen(id) { commit({ ...idx, open: id }); },
    createOwn(r, tab, auto) {
      const base = fresh();
      const id = `own-${base.nextOwn}`;
      store.write(id, r);
      commit({ ...base, open: idx.open, own: [...base.own, { id, name: null, auto, tab }], nextOwn: base.nextOwn + 1 });
      return id;
    },
    rename(id, name) {
      const t = name === null ? null : name.trim();
      commit({ ...idx, own: idx.own.map(o => o.id === id ? { ...o, name: t ? t : null } : o) });
    },
    remove(id) {
      const slot = ownSlot(id);
      if (!slot) throw new Error(`not an own slot: ${id}`);
      const e = entry(id);
      const saved: SavedSlot = { slot, recipe: e?.recipe ?? null, raw: e && e.error !== null ? e.raw : null };
      deleted.add(id);
      commit({ ...idx, own: idx.own.filter(o => o.id !== id) });
      cache.set(id, null);
      drop(SLOT_PREFIX + id);
      return saved;
    },
    restore(saved) {
      const { slot } = saved;
      if (saved.raw !== null) {
        cache.delete(slot.id);
        put(SLOT_PREFIX + slot.id, saved.raw);
        if (!storage) cache.set(slot.id, { raw: saved.raw, recipe: null, error: 'bad payload' });
      } else if (saved.recipe) store.write(slot.id, saved.recipe);
      deleted.delete(slot.id);
      commit({ ...idx, own: [...idx.own.filter(o => o.id !== slot.id), slot] });
    },
    onExternalChange(cb) { listeners.push(cb); },
  };
  return store;
}
