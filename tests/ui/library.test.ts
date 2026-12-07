import { expect, test, vi } from 'vitest';
import { GREY_CUBE } from '../../src/editor/recipe';
import { loadLibrary, menuSections } from '../../src/ui/library';

test('loadLibrary: plain first, then the 15 starters in index order, with no warnings', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const lib = loadLibrary();
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
  expect(lib[0]).toEqual({ name: 'plain', group: 'plain', recipe: GREY_CUBE });
  expect(lib).toHaveLength(16);
  expect(lib.slice(1, 3).map(s => s.name)).toEqual(['Running bond', 'Herringbone']);
  expect(lib.at(-1)?.name).toBe('Wave bond');
});

test('menuSections: plain unlabelled first, then square, trihex, arcs with five each, in index order', () => {
  const lib = loadLibrary();
  const secs = menuSections(lib);
  expect(secs.map(s => [s.label, s.items.length])).toEqual([[null, 1], ['square', 5], ['trihex', 5], ['arcs', 5]]);
  expect(secs.flatMap(s => s.items.map(i => i.at))).toEqual(lib.map((_, k) => k));
  expect(secs[0].items[0].name).toBe('plain');
});
