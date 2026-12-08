/// <reference types="vite/client" />
// The library's data: every JSON file in starters/library/ bundled by Vite, checked by the pure
// validateLibrary. A starter's group is its lattice; the plains are slots.ts's, not entries.

import { validateLibrary, type LibraryEntry } from '../editor/library';
import type { Recipe } from '../editor/recipe';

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

/** The library in index order. */
export function loadLibrary(): Starter[] {
  return loadEntries().map((e: LibraryEntry) => ({ name: e.name, group: e.lattice, recipe: e.recipe }));
}
