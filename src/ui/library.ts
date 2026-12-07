/// <reference types="vite/client" />
// The starters menu's data: every JSON file in starters/library/ bundled by Vite, checked by the
// pure validateLibrary. The grey cube heads the list as "plain" and belongs to no group.

import { validateLibrary, type LibraryEntry } from '../editor/library';
import { GREY_CUBE, type Recipe } from '../editor/recipe';

export interface Starter { name: string; group: string; recipe: Recipe }

const modules = import.meta.glob<unknown>('../../starters/library/*.json', { eager: true, import: 'default' });

/** "plain", then the library in index order. A malformed file is left out with a console warning. */
export function loadLibrary(): Starter[] {
  const files: Record<string, unknown> = {};
  for (const [path, json] of Object.entries(modules)) files[path.slice(path.lastIndexOf('/') + 1)] = json;
  const index = files['index.json'];
  delete files['index.json'];
  const { entries, errors } = validateLibrary(index, files);
  for (const e of errors) console.warn(`starters: ${e}`);
  return [{ name: 'plain', group: 'plain', recipe: GREY_CUBE }, ...entries.map((e: LibraryEntry) => ({ name: e.name, group: e.group, recipe: e.recipe }))];
}
