// Reachability (spec §5.8): a starter is something a user can draw. Each file listed in
// starterMoves.ts is rebuilt from its moves through the editor's own snaps, draw and erase tools
// (construct.ts) and must come out as the very recipe on disk, so the same arrangement.

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { buildArrangement } from '../../src/kernel/index';
import { construct } from './construct';
import { constructions } from './starterMoves';

const DIR = new URL('../../starters/library/', import.meta.url);

describe.each(Object.entries(constructions))('%s', (file, c) => {
  test('is the recipe its moves make in the editor', () => {
    const disk = JSON.parse(readFileSync(new URL(file, DIR), 'utf8')) as { name: string; recipe: { snapDensity: number; geometry: unknown } };
    const made = construct(c.base, c.moves);
    expect(disk.name).toBe(c.name);
    expect(disk.recipe.snapDensity).toBe(made.snapDensity);
    expect(disk.recipe.geometry).toEqual(made.geometry);
    expect(buildArrangement(made.geometry).hash).toBe(buildArrangement(disk.recipe.geometry as typeof made.geometry).hash);
  });
});
