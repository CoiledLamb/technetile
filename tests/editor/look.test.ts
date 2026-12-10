import { expect, test } from 'vitest';
import { lookOf, sameLook } from '../../src/editor/look';
import { MARBLE_DEFAULT } from '../../src/editor/material';
import { GREY_CUBE } from '../../src/editor/recipe';

test('sameLook compares surface and material', () => {
  const a = lookOf({ ...GREY_CUBE, material: MARBLE_DEFAULT });
  expect(sameLook(a, lookOf({ ...GREY_CUBE, material: structuredClone(MARBLE_DEFAULT) }))).toBe(true);
  expect(sameLook(a, { ...a, material: { ...MARBLE_DEFAULT, colours: { ...MARBLE_DEFAULT.colours, base: '#000000' } } })).toBe(false);
  expect(sameLook(a, lookOf(GREY_CUBE))).toBe(false);
  expect(sameLook(lookOf(GREY_CUBE), { surface: { ...GREY_CUBE.surface, groutMm: 9 }, material: null, paint: null })).toBe(false);
  expect(lookOf(GREY_CUBE).material).toBeNull();
});
