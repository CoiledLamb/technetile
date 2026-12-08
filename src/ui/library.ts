/// <reference types="vite/client" />
// The starters menu's data: every JSON file in starters/library/ bundled by Vite, checked by the
// pure validateLibrary. The grey cube heads the list as "plain" and belongs to no group; every other
// starter's group is its lattice.

import { LATTICE_GLYPHS, validateLibrary, type LibraryEntry } from '../editor/library';
import { GREY_CUBE, type Recipe } from '../editor/recipe';

export interface Starter { name: string; group: string; recipe: Recipe }

const modules = import.meta.glob<unknown>('../../starters/library/*.json', { eager: true, import: 'default' });

/** The library's valid entries in index order. A malformed file is left out with a console warning. */
export function loadEntries(): LibraryEntry[] {
  const files: Record<string, unknown> = {};
  for (const [path, json] of Object.entries(modules)) files[path.slice(path.lastIndexOf('/') + 1)] = json;
  const index = files['index.json'];
  delete files['index.json'];
  const { entries, errors } = validateLibrary(index, files);
  for (const e of errors) console.warn(`starters: ${e}`);
  return entries;
}

/** "plain", then the library in index order. */
export function loadLibrary(): Starter[] {
  return [{ name: 'plain', group: 'plain', recipe: GREY_CUBE }, ...loadEntries().map((e: LibraryEntry) => ({ name: e.name, group: e.lattice, recipe: e.recipe }))];
}

/**
 * The menu's sections in list order: "plain" alone (no label), then one section per lattice,
 * labelled with its sidebar glyph, in the order the groups first appear. `at` is the starter's
 * index in the list.
 */
export function menuSections(list: Starter[]): { label: string | null; items: { at: number; name: string }[] }[] {
  const out: { label: string | null; items: { at: number; name: string }[] }[] = [];
  list.forEach((s, at) => {
    const label = s.group === 'plain' ? null : (LATTICE_GLYPHS.find(([l]) => l === s.group)?.[1] ?? s.group);
    let sec = out.find(x => x.label === label);
    if (!sec) { sec = { label, items: [] }; out.push(sec); }
    sec.items.push({ at, name: s.name });
  });
  return out;
}
