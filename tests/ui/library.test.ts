import { expect, test, vi } from 'vitest';
import { loadLibrary } from '../../src/ui/library';

test('loadLibrary: the 21 starters in index order, each grouped by its lattice, with no warnings', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const lib = loadLibrary();
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
  expect(lib).toHaveLength(21);
  expect(lib.slice(0, 2).map(s => s.name)).toEqual(['Running bond', 'Herringbone']);
  for (const s of lib) expect(s.group).toBe(s.recipe.geometry.skeleton.lattice);
  expect(lib.map(s => s.name)).not.toContain('plain');
});
