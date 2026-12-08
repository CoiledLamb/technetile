// Preset slots: the sidebar's editable presets, one tab per lattice. Pure model: ids, plains, tab
// order, auto names, startup resolution and index merging. Storage and UI live elsewhere.
// Pure ES2022, no DOM.

import type { LatticeType } from '../kernel/index';
import type { LibraryEntry } from './library';
import { GREY_CUBE, sameRecipe, type Recipe } from './recipe';
import { DEFAULT_SURFACE } from './surface';

export type SlotId = string;
export type Tab = LatticeType;
/** A plain (empty lattice) or a library starter; its recipe is the default a stored copy can differ from. */
export interface BuiltinSlot { id: SlotId; kind: 'plain' | 'builtin'; name: string; tab: Tab; recipe: Recipe }
/** A user's own slot: `name` is the user's rename, `auto` the generated one. The recipe lives in storage. */
export interface OwnSlot { id: SlotId; name: string | null; auto: string; tab: Tab }
export interface SlotIndex { version: 1; open: SlotId; own: OwnSlot[]; nextOwn: number }

export const TABS: readonly Tab[] = ['square', 'triangle', 'hexagon'];
/** What the presets panel lists: one lattice's slots, or every lattice's in tab order. */
export type View = Tab | 'all';
const ownNumber = (id: SlotId): number => { const m = /^own-(\d+)$/.exec(id); return m ? Number(m[1]) : 0; };

/** The empty tile of a tab: the grey cube, with only the lattice changed. */
export function plainRecipe(tab: Tab): Recipe {
  const g = GREY_CUBE.geometry;
  return { ...GREY_CUBE, surface: DEFAULT_SURFACE, geometry: { ...g, skeleton: { ...g.skeleton, cellMm: [...g.skeleton.cellMm], drop: [...g.skeleton.drop], lattice: tab }, repeat: [...g.repeat], strokes: [...g.strokes], erasures: [...g.erasures], roles: [...g.roles] } };
}

/** The three plains, then the library's entries in index order. */
export function builtinSlots(entries: LibraryEntry[]): BuiltinSlot[] {
  return [
    ...TABS.map((tab): BuiltinSlot => ({ id: `plain-${tab}`, kind: 'plain', name: 'plain', tab, recipe: plainRecipe(tab) })),
    ...entries.map((e): BuiltinSlot => ({ id: e.file, kind: 'builtin', name: e.name, tab: e.lattice, recipe: e.recipe })),
  ];
}

export function emptyIndex(): SlotIndex { return { version: 1, open: 'plain-square', own: [], nextOwn: 1 }; }

export function slotName(s: BuiltinSlot | OwnSlot): string { return 'auto' in s ? s.name ?? s.auto : s.name; }

/** `<base> <k>` (k >= 2) for a copy of a source, `Shared <k>` for a link, `Mine <k>` for a migration; the smallest k not taken. */
export function autoName(base: string, taken: string[], from: 'source' | 'link' | 'migrated'): string {
  const [stem, first] = from === 'source' ? [base, 2] : from === 'link' ? ['Shared', 1] : ['Mine', 1];
  for (let k = first; ; k++) if (!taken.includes(`${stem} ${k}`)) return `${stem} ${k}`;
}

/** A tab's slot ids: its plain, own slots newest first, then its built-ins in index order; `all` runs the tabs in order. */
export function tabOrder(tab: View, builtins: BuiltinSlot[], idx: SlotIndex, yours: Set<SlotId>, yoursOnly: boolean): SlotId[] {
  if (tab === 'all') return TABS.flatMap(t => tabOrder(t, builtins, idx, yours, yoursOnly));
  const plain = builtins.filter(b => b.tab === tab && b.kind === 'plain').map(b => b.id);
  const mine = idx.own.filter(o => o.tab === tab).sort((a, b) => ownNumber(b.id) - ownNumber(a.id)).map(o => o.id);
  const lib = builtins.filter(b => b.tab === tab && b.kind === 'builtin').map(b => b.id);
  const all = [...plain, ...mine, ...lib];
  return yoursOnly ? all.filter(id => yours.has(id)) : all;
}

/** Own slots always; a plain or built-in only once its stored copy differs from its default. */
export function isYours(id: SlotId, idx: SlotIndex, stored: Map<SlotId, Recipe>, builtins: BuiltinSlot[]): boolean {
  if (idx.own.some(o => o.id === id)) return true;
  const b = builtins.find(s => s.id === id);
  const r = stored.get(id);
  return b !== undefined && r !== undefined && !sameRecipe(r, b.recipe);
}

/** What to open at startup: the slot a shared link matches (open one first, own before built-in), a new slot for an unknown link, else the last open one. */
export function resolveStartup(idx: SlotIndex, link: Recipe | null, recipeOf: (id: SlotId) => Recipe | null, builtins: BuiltinSlot[]):
  { open: SlotId } | { create: { recipe: Recipe; from: 'link' } } {
  if (link === null) return { open: recipeOf(idx.open) !== null ? idx.open : 'plain-square' };
  const openRecipe = recipeOf(idx.open);
  if (openRecipe !== null && sameRecipe(link, openRecipe)) return { open: idx.open };
  for (const id of [...idx.own.map(o => o.id), ...builtins.map(b => b.id)]) {
    const r = recipeOf(id);
    if (r !== null && sameRecipe(link, r)) return { open: id };
  }
  return { create: { recipe: link, from: 'link' } };
}

/** Another tab's index and ours, combined: own slots by id (our entry wins), minus the deleted; nextOwn never goes back. */
export function mergeIndex(disk: SlotIndex, mine: SlotIndex, deleted: Set<SlotId>): SlotIndex {
  const byId = new Map<SlotId, OwnSlot>();
  for (const o of disk.own) byId.set(o.id, o);
  for (const o of mine.own) byId.set(o.id, o); // keeps the disk position, takes our entry
  const nextOwn = Math.max(disk.nextOwn, mine.nextOwn, ...[...byId.keys()].map(id => 1 + ownNumber(id)));
  return { version: 1, open: mine.open, own: [...byId.values()].filter(o => !deleted.has(o.id)), nextOwn };
}
