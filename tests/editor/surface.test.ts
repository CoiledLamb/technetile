import { describe, expect, test } from 'vitest';
import { GREY_CUBE } from '../../src/editor/recipe';
import { DEFAULT_SURFACE, autoExtent, previewSize, reachMm, setSurface, texelDensity } from '../../src/editor/surface';

describe('texture extent', () => {
  test('autoExtent', () => {
    expect(autoExtent({ wMm: 300, hMm: 300 })).toEqual([5, 5]);
    expect(autoExtent({ wMm: 300, hMm: 519.6 })).toEqual([5, 3]);
    expect(autoExtent({ wMm: 2000, hMm: 50 })).toEqual([1, 16]);
  });
  test('previewSize', () => {
    expect(previewSize({ wMm: 300, hMm: 300 }, [5, 5])).toEqual([1024, 1024]);
    expect(previewSize({ wMm: 300, hMm: 519.6 }, [5, 3])).toEqual([984, 1024]);
  });
  test('texelDensity', () => expect(texelDensity({ wMm: 300, hMm: 300 }, [5, 5])).toBe(683));
});

describe('setSurface', () => {
  test('grout width out of range', () => expect(setSurface(GREY_CUBE, { groutMm: 25 })).toEqual({ error: '0–20 mm' }));
  test('the other ranges', () => {
    expect(setSurface(GREY_CUBE, { bevelMm: 21 })).toEqual({ error: '0–20 mm' });
    expect(setSurface(GREY_CUBE, { groutDepthMm: 11 })).toEqual({ error: '0–10 mm' });
    expect(setSurface(GREY_CUBE, { extent: [0, 3] })).toEqual({ error: '1–16' });
  });
  test('a null extent returns to auto, with no key', () => {
    const a = setSurface(GREY_CUBE, { extent: [2, 3] });
    if (!('recipe' in a)) throw new Error(a.error);
    expect(a.recipe.surface.extent).toEqual([2, 3]);
    const b = setSurface(a.recipe, { extent: null });
    if (!('recipe' in b)) throw new Error(b.error);
    expect('extent' in b.recipe.surface).toBe(false);
  });
  test('does not touch the source recipe', () => {
    setSurface(GREY_CUBE, { groutMm: 5 });
    expect(GREY_CUBE.surface).toEqual(DEFAULT_SURFACE);
  });
});

test('reachMm', () => expect(reachMm(DEFAULT_SURFACE)).toBe(5.5));
