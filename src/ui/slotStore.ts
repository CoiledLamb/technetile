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

function makeEntry(raw: string): Entry {
  let error = 'bad payload';
  try {
    const p = parseRecipe(JSON.parse(raw));
    if ('recipe' in p) return { raw, recipe: p.recipe, error: null };
    error = p.error;
  } catch { /* unparseable text */ }
  return { raw, recipe: null, error };
}

/** Numbers n of every `technetile.slot.own-<n>` key in storage. */
function storedOwnNumbers(storage: Storage): number[] {
  const out: number[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i) ?? '';
      const m = k.startsWith(SLOT_PREFIX) ? /^own-(\d+)$/.exec(k.slice(SLOT_PREFIX.length)) : null;
      if (m) out.push(Number(m[1]));
    }
  } catch { /* unreadable storage: nothing to scan */ }
  return out.sort((a, b) => a - b);
}

/** Never hand out an own number whose recipe key exists, and adopt every own recipe key the index does not
 *  list (except this tab's deleted ids): auto name "Mine k" (smallest free k), tab from the recipe's own
 *  lattice ("square" when unparseable). */
function reconcile(storage: Storage, ix: SlotIndex, deleted: Set<SlotId>): SlotIndex {
  const nums = storedOwnNumbers(storage);
  const own = [...ix.own];
  for (const n of nums) {
    const id = `own-${n}`;
    if (own.some(o => o.id === id) || deleted.has(id)) continue;
    let raw: string | null = null;
    try { raw = storage.getItem(SLOT_PREFIX + id); } catch { /* skip */ }
    if (raw === null) continue;
    const e = makeEntry(raw);
    own.push({ id, name: null, auto: autoName('Mine', own.map(o => o.auto), 'migrated'), tab: e.recipe?.geometry.skeleton.lattice ?? 'square' });
  }
  return { ...ix, own, nextOwn: Math.max(ix.nextOwn, ...nums.map(n => n + 1)) };
}

/** The index on disk (a bad or missing one is rebuilt from the own recipe keys), without writing. */
function loadIndex(storage: Storage, onNotice: (line: string) => void): SlotIndex {
  const d = readDiskIndex(storage);
  if (d && 'index' in d) return reconcile(storage, d.index, new Set());
  if (d) onNotice('slots: bad payload');
  return reconcile(storage, emptyIndex(), new Set());
}

/** Writes the index; a bad one on disk is first copied to a backup key. Throws when storage refuses. */
function writeIndex(storage: Storage, ix: SlotIndex): void {
  const d = readDiskIndex(storage);
  if (d && 'bad' in d && storage.getItem(BAD_INDEX_KEY) === null) storage.setItem(BAD_INDEX_KEY, d.bad);
  storage.setItem(INDEX_KEY, JSON.stringify(ix));
}

/** The old single autosave becomes own slot "Mine 1" (or just goes, when an own slot already holds it;
 *  an equal built-in/plain is opened when there was no index). Only the legacy key's removal marks it done,
 *  and it goes after the new entries are written; an unparseable one is left untouched. Returns the index
 *  the store should start from, which holds the migrated slot even if writing the index failed. */
export function migrateLegacy(storage: Storage, builtins: BuiltinSlot[], onNotice: (line: string) => void = () => {}): SlotIndex {
  const hadIndex = readDiskIndex(storage) !== null;
  const base = loadIndex(storage, onNotice);
  let raw: string | null;
  try { raw = storage.getItem(LEGACY_KEY); } catch { return base; }
  if (raw === null) return base;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { onNotice('autosave: bad payload'); return base; }
  const parsed = parseRecipe(json);
  if ('error' in parsed) { onNotice(`autosave: ${parsed.error}`); return base; }
  const r = parsed.recipe;
  const gone = (): void => { try { storage.removeItem(LEGACY_KEY); } catch { onNotice('autosave: full'); } };
  const held = base.own.some(o => { try { const v = storage.getItem(SLOT_PREFIX + o.id); const e = v === null ? null : makeEntry(v); return e?.recipe != null && sameRecipe(e.recipe, r); } catch { return false; } });
  if (held) { gone(); return base; }
  const same = builtins.find(b => sameRecipe(b.recipe, r));
  if (same) {
    const next = hadIndex ? base : { ...base, open: same.id };
    try { writeIndex(storage, next); } catch { onNotice('autosave: full'); return next; }
    gone();
    return next;
  }
  const id = `own-${base.nextOwn}`;
  try { storage.setItem(SLOT_PREFIX + id, JSON.stringify(r)); } catch { onNotice('autosave: full'); return base; }
  const next: SlotIndex = {
    version: 1, open: id, nextOwn: base.nextOwn + 1,
    own: [...base.own, { id, name: null, auto: autoName('Mine', base.own.map(o => o.auto), 'migrated'), tab: r.geometry.skeleton.lattice }],
  };
  try { writeIndex(storage, next); } catch { onNotice('autosave: full'); return next; }
  gone();
  return next;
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
  let idx = storage === null ? emptyIndex() : migrateLegacy(storage, builtins, notice);

  function entry(id: SlotId): Entry | null {
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    let raw: string | null = null;
    if (storage) { try { raw = storage.getItem(SLOT_PREFIX + id); } catch { raw = null; } }
    const e = raw === null ? null : makeEntry(raw);
    if (e && e.error !== null) notice(`slot ${id}: ${e.error}`);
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
    idx = merged(storage, next);
    try { writeIndex(storage, idx); } catch { notice('autosave: full'); }
    return idx;
  }

  /** Disk and ours combined; a bad or missing disk index is rebuilt from the own recipe keys. */
  function merged(s: Storage, mine: SlotIndex): SlotIndex {
    const d = readDiskIndex(s);
    return reconcile(s, d && 'index' in d ? mergeIndex(d.index, mine, deleted) : mine, deleted);
  }
  /** The index as it would be if written now, for numbering. */
  function fresh(): SlotIndex { return storage ? merged(storage, idx) : idx; }

  events?.addEventListener('storage', e => {
    if (e.key === null) cache.clear();
    else if (e.key.startsWith(SLOT_PREFIX)) cache.delete(e.key.slice(SLOT_PREFIX.length));
    const ownKey = e.key !== null && /^own-\d+$/.test(e.key.slice(SLOT_PREFIX.length)) && e.key.startsWith(SLOT_PREFIX);
    if (e.key === null || e.key === INDEX_KEY || ownKey) {
      if (storage) {
        // an own recipe key's event re-runs this too: a delete elsewhere may have reached us index-first
        const d = readDiskIndex(storage);
        // our own slots the disk index lacks stay while their recipe key exists (their index write failed)
        const onDisk = new Set(d && 'index' in d ? d.index.own.map(o => o.id) : []);
        const live = new Set(storedOwnNumbers(storage).map(n => `own-${n}`));
        const keep = { ...emptyIndex(), open: idx.open, nextOwn: idx.nextOwn, own: idx.own.filter(o => !onDisk.has(o.id) && live.has(o.id)) };
        deleted = new Set();
        idx = reconcile(storage, d && 'index' in d ? mergeIndex(d.index, keep, deleted) : keep, deleted);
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
        cache.set(slot.id, makeEntry(saved.raw)); // kept in memory even if the write fails
        put(SLOT_PREFIX + slot.id, saved.raw);
      } else if (saved.recipe) store.write(slot.id, saved.recipe);
      deleted.delete(slot.id);
      commit({ ...idx, own: [...idx.own.filter(o => o.id !== slot.id), slot] });
    },
    onExternalChange(cb) { listeners.push(cb); },
  };
  return store;
}
