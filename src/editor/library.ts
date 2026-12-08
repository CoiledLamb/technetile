// The starter library (spec §5.8): curated recipes, data only. Each file in starters/library/ is
// `{ name, group, recipe }`, and index.json lists the file names in menu order. Adding a starter
// takes a file and an index line, no code. Pure ES2022: the UI does the file loading.

import type { LatticeType } from '../kernel/index';
import { parseRecipe, type Recipe } from './recipe';

/** The menu's groups in order, each with the glyph the sidebar's lattice control uses. */
export const LATTICE_GLYPHS: readonly (readonly [LatticeType, string])[] = [['square', '□'], ['triangle', '△'], ['hexagon', '⬡']];
export interface LibraryEntry { file: string; name: string; lattice: LatticeType; recipe: Recipe }

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * The library's entries in index order, plus one terse error per problem: an index that is not a
 * list of names, a listed file that is missing or malformed, a file the index does not list, a
 * repeated name. Malformed entries are left out; the rest still load. Never throws.
 * `files` maps a file name (as the index lists it) to its parsed JSON.
 */
export function validateLibrary(index: unknown, files: Record<string, unknown>): { entries: LibraryEntry[]; errors: string[] } {
  const errors: string[] = [];
  const entries: LibraryEntry[] = [];
  if (!Array.isArray(index) || !index.every(n => typeof n === 'string')) return { entries, errors: ['index: bad shape'] };
  const listed = new Set<string>();
  const names = new Set<string>();
  for (const file of index as string[]) {
    if (listed.has(file)) { errors.push(`${file}: listed twice`); continue; }
    listed.add(file);
    if (!Object.prototype.hasOwnProperty.call(files, file)) { errors.push(`${file}: missing`); continue; }
    const raw = files[file];
    if (!isObject(raw)) { errors.push(`${file}: bad shape`); continue; }
    const { name } = raw;
    if (typeof name !== 'string' || name.length === 0) { errors.push(`${file}: bad name`); continue; }
    if (names.has(name)) { errors.push(`${file}: name ${name} repeated`); continue; }
    const parsed = parseRecipe(raw.recipe);
    if ('error' in parsed) { errors.push(`${file}: ${parsed.error}`); continue; }
    names.add(name);
    entries.push({ file, name, lattice: parsed.recipe.geometry.skeleton.lattice, recipe: parsed.recipe });
  }
  for (const file of Object.keys(files)) if (!listed.has(file)) errors.push(`${file}: not in index`);
  return { entries, errors };
}
