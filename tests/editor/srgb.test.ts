import { describe, expect, test } from 'vitest';
import { linearToSrgb, srgbToLinear } from '../../src/editor/srgb';

describe('srgb', () => {
  test('the linear segment ends at 0.04045', () => expect(srgbToLinear(0.04045)).toBe(0.04045 / 12.92));
  test('mid grey', () => expect(srgbToLinear(0.5)).toBeCloseTo(0.214041140, 9));
  test('every 8-bit value round-trips', () => {
    for (let k = 0; k <= 255; k++) expect(Math.abs(linearToSrgb(srgbToLinear(k / 255)) * 255 - k)).toBeLessThan(1e-9);
  });
});
