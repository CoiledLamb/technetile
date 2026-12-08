import { expect, test, vi } from 'vitest';
import { GREY_CUBE } from '../../src/editor/recipe';
import { loadLibrary, menuSections } from '../../src/ui/library';

test('loadLibrary: plain first, then the 15 starters in index order, each grouped by its lattice, with no warnings', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const lib = loadLibrary();
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
  expect(lib[0]).toEqual({ name: 'plain', group: 'plain', recipe: GREY_CUBE });
  expect(lib).toHaveLength(16);
  expect(lib.slice(1, 3).map(s => s.name)).toEqual(['Running bond', 'Herringbone']);
  for (const s of lib.slice(1)) expect(s.group).toBe(s.recipe.geometry.skeleton.lattice);
});

test('menuSections: plain unlabelled first, then one section per lattice labelled with its sidebar glyph, in index order', () => {
  const lib = loadLibrary();
  const secs = menuSections(lib);
  expect(secs.map(s => [s.label, s.items.length])).toEqual([[null, 1], ['□', 9], ['△', 3], ['⬡', 3]]);
  expect(secs.flatMap(s => s.items.map(i => i.at))).toEqual(lib.map((_, k) => k));
  expect(secs[0].items[0].name).toBe('plain');
  expect(secs[1].items.map(i => i.name)).toContain('Centre triangle'); // a square-lattice starter that reads as triangles
});
