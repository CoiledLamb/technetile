import { describe, expect, test } from 'vitest';
import { GREY_CUBE, MIGRATIONS, nextSeq, parseRecipe, sameRecipe, type Recipe } from '../../src/editor/recipe';
import type { Geometry } from '../../src/kernel';
import { starters } from './starters';
import { loadEntries } from '../../src/ui/library';
import { DEFAULT_SURFACE } from '../../src/editor/surface';
import { MARBLE_DEFAULT } from '../../src/editor/material';

const wrap = (geometry: Geometry): unknown => ({ version: 1, geometry, snapDensity: 2 });

describe('parseRecipe', () => {
  test('there are starters', () => expect(starters.length).toBeGreaterThan(5));
  test.each(starters)('starter $name parses', ({ geometry }) => {
    const r = parseRecipe(wrap(geometry));
    expect('recipe' in r).toBe(true);
  });
  test('version 2 is a newer version', () => {
    expect(parseRecipe({ version: 2, geometry: GREY_CUBE.geometry, snapDensity: 2 })).toEqual({ error: 'newer version' });
  });
  test.each([
    ['wrong-typed repeat', { version: 1, geometry: { ...GREY_CUBE.geometry, repeat: 'x' }, snapDensity: 2 }],
    ['missing geometry', { version: 1, snapDensity: 2 }],
    ['null', null],
    ['string', 'x'],
    ['array', []],
    ['bad version', { version: 'a', geometry: GREY_CUBE.geometry, snapDensity: 2 }],
    ['bad snapDensity', { version: 1, geometry: GREY_CUBE.geometry, snapDensity: 7 }],
  ])('%s gives an error without throwing', (_n, input) => {
    const r = parseRecipe(input);
    expect('error' in r).toBe(true);
  });
  test('snapDensity defaults to 2 when absent', () => {
    const r = parseRecipe({ version: 1, geometry: GREY_CUBE.geometry });
    expect('recipe' in r && r.recipe.snapDensity).toBe(2);
  });
  test('normalises seq', () => {
    const g = structuredClone(starters.find(s => s.geometry.erasures.length > 0)!.geometry);
    const r = parseRecipe(wrap(g));
    if (!('recipe' in r)) throw new Error(r.error);
    expect(r.recipe.geometry.erasures.every(e => typeof e.seq === 'number')).toBe(true);
    expect(r.recipe.geometry.strokes.every(s => typeof s.seq === 'number')).toBe(true);
  });
  test('a link whose normalised seq would pass MAX_SAFE_INTEGER is refused', () => {
    const geometry = (top: number): Geometry => ({
      ...GREY_CUBE.geometry,
      strokes: [{ id: 'a', kind: 'seg', p: { k: 'g', i: 0, j: 0, u: [0, 1], v: [1, 2] }, q: { k: 'g', i: 0, j: 0, u: [1, 2], v: [1, 2] }, seq: top }],
      erasures: [{ stroke: 'sk.h.0.0', near: [0.25, 0] }, { stroke: 'sk.h.0.0', near: [0.75, 0] }],
    });
    expect(parseRecipe(wrap(geometry(Number.MAX_SAFE_INTEGER - 1)))).toEqual({ error: 'bad geometry: recipe-invalid' });
    const ok = parseRecipe(wrap(geometry(Number.MAX_SAFE_INTEGER - 2)));
    expect('recipe' in ok && ok.recipe.geometry.erasures.map(e => e.seq)).toEqual([Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]);
  });
  test('migrations table is empty for v1', () => expect(Object.keys(MIGRATIONS)).toEqual([]));
});

describe('nextSeq', () => {
  test('1 for the grey cube', () => expect(nextSeq(GREY_CUBE)).toBe(1));
  test('max + 1 otherwise', () => {
    const g: Geometry = {
      ...GREY_CUBE.geometry,
      strokes: [{ id: 'a', kind: 'seg', p: { k: 'g', i: 0, j: 0, u: [0, 1], v: [0, 1] }, q: { k: 'g', i: 1, j: 0, u: [0, 1], v: [0, 1] }, seq: 4 }],
      erasures: [{ stroke: 'a', near: [0.5, 0], seq: 6 }],
    };
    expect(nextSeq({ ...GREY_CUBE, geometry: g })).toBe(7);
  });
  test('all-zero seq still floors at 1', () => {
    const g: Geometry = { ...GREY_CUBE.geometry, erasures: [{ stroke: 'a', near: [0.5, 0], seq: 0 }] };
    expect(nextSeq({ ...GREY_CUBE, geometry: g })).toBe(1);
  });
});

describe('sameRecipe', () => {
  test('deep equality', () => {
    const a: Recipe = structuredClone(GREY_CUBE);
    expect(sameRecipe(a, GREY_CUBE)).toBe(true);
    expect(sameRecipe({ ...a, snapDensity: 3 }, GREY_CUBE)).toBe(false);
    expect(sameRecipe({ ...a, geometry: { ...a.geometry, repeat: [2, 1] } }, GREY_CUBE)).toBe(false);
  });
});

describe('surface in the recipe', () => {
  const bare = { version: 1, geometry: GREY_CUBE.geometry };
  test('a recipe without surface parses to the grey cube surface', () => {
    const r = parseRecipe(bare);
    if (!('recipe' in r)) throw new Error(r.error);
    expect(r.recipe.surface).toEqual(DEFAULT_SURFACE);
    expect('extent' in r.recipe.surface).toBe(false);
  });
  test('a partial surface keeps its own fields', () => {
    const r = parseRecipe({ ...bare, surface: { groutMm: 5 } });
    if (!('recipe' in r)) throw new Error(r.error);
    expect(r.recipe.surface).toEqual({ ...DEFAULT_SURFACE, groutMm: 5 });
  });
  test.each([
    { groutMm: 21 }, { groutDepthMm: -1 }, { bevel: 'fillet' }, { extent: [0, 1] }, { extent: [17, 1] }, { extent: [1.5, 2] }, { bevelMm: NaN },
  ])('a bad surface is refused: %j', surface => {
    expect(parseRecipe({ ...bare, surface })).toEqual({ error: 'bad surface' });
  });
  test.each(loadEntries().map(e => [e.name, e.recipe] as const))('a parsed recipe re-parses equal: %s', (_n, parsed) => {
    const again = parseRecipe(JSON.parse(JSON.stringify(parsed)));
    if (!('recipe' in again)) throw new Error(again.error);
    expect(sameRecipe(again.recipe, parsed)).toBe(true);
  });
});

describe('material in the recipe', () => {
  const bare = { version: 1, geometry: GREY_CUBE.geometry, snapDensity: 2 };
  test('a recipe without material round-trips without the key', () => {
    const r = parseRecipe(bare);
    if (!('recipe' in r)) throw new Error(r.error);
    expect('material' in r.recipe).toBe(false);
    const again = parseRecipe(JSON.parse(JSON.stringify(r.recipe)));
    expect('recipe' in again && 'material' in again.recipe).toBe(false);
  });
  test('the default marble round-trips equal', () => {
    const r = parseRecipe({ ...bare, material: MARBLE_DEFAULT });
    if (!('recipe' in r)) throw new Error(r.error);
    expect(r.recipe.material).toEqual(MARBLE_DEFAULT);
    const again = parseRecipe(JSON.parse(JSON.stringify(r.recipe)));
    expect('recipe' in again && sameRecipe(again.recipe, r.recipe)).toBe(true);
  });
  test('a bad material is refused', () => {
    expect(parseRecipe({ ...bare, material: { ...MARBLE_DEFAULT, veins: 2 } })).toEqual({ error: 'bad material' });
    expect(parseRecipe({ ...bare, material: null })).toEqual({ error: 'bad material' });
  });
});
