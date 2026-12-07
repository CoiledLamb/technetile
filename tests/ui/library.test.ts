import { expect, test, vi } from 'vitest';
import { GREY_CUBE } from '../../src/editor/recipe';
import { loadLibrary } from '../../src/ui/library';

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
