import { describe, expect, test } from 'vitest';
import { GREY_CUBE } from '../../src/editor/recipe';
import { DEFAULT_SURFACE, autoExtent, heightRange, previewSize, reachMm, sameSurface, setSurface, texelDensity } from '../../src/editor/surface';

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

describe('heightRange', () => {
  test('down to the grout floor or the groove, whichever is deeper', () => {
    expect(heightRange({ ...DEFAULT_SURFACE, groutDepthMm: 2 })).toEqual([-2, 0]);
    expect(heightRange({ ...DEFAULT_SURFACE, groutDepthMm: 0.5 })).toEqual([-1.5, 0]);
    expect(heightRange({ ...DEFAULT_SURFACE, groutDepthMm: 0 })).toEqual([-1.5, 0]);
  });
});

describe('sameSurface', () => {
  test('equal values, whatever the key order', () => {
    const { groutMm, groutDepthMm, bevel, bevelMm } = DEFAULT_SURFACE;
    expect(sameSurface(DEFAULT_SURFACE, { bevelMm, bevel, groutDepthMm, groutMm })).toBe(true);
    expect(sameSurface({ ...DEFAULT_SURFACE, extent: [2, 3] }, { ...DEFAULT_SURFACE, extent: [2, 3] })).toBe(true);
  });
  test('any field differing', () => {
    expect(sameSurface(DEFAULT_SURFACE, { ...DEFAULT_SURFACE, groutMm: 4 })).toBe(false);
    expect(sameSurface(DEFAULT_SURFACE, { ...DEFAULT_SURFACE, groutDepthMm: 1 })).toBe(false);
    expect(sameSurface(DEFAULT_SURFACE, { ...DEFAULT_SURFACE, bevel: 'round' })).toBe(false);
    expect(sameSurface(DEFAULT_SURFACE, { ...DEFAULT_SURFACE, bevelMm: 2 })).toBe(false);
    expect(sameSurface(DEFAULT_SURFACE, { ...DEFAULT_SURFACE, extent: [2, 3] })).toBe(false);
    expect(sameSurface({ ...DEFAULT_SURFACE, extent: [2, 3] }, { ...DEFAULT_SURFACE, extent: [3, 2] })).toBe(false);
  });
});
