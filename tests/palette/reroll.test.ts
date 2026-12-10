import { describe, expect, test } from 'vitest';
import { paletteDistance, rerollFloor } from '../../src/palette/distance';
import { generate, proposeColour } from '../../src/palette/generate';
import { circDist } from '../../src/palette/hues';
import type { OKLCH } from '../../src/palette/types';
import { star, testRule } from './fixtures';

const rule = testRule();
const pal = (res: ReturnType<typeof generate>) => Object.fromEntries(Object.entries(res.colours).map(([k, v]) => [k, v.oklch]));

describe('distance', () => {
  test('distance is 0 for identical, symmetric, and order-free over slot ids', () => {
    const a = { x: { L: 0.9, C: 0.01, h: 10 }, y: { L: 0.3, C: 0.1, h: 200 } };
    const b = { p: { L: 0.3, C: 0.1, h: 200 }, q: { L: 0.9, C: 0.01, h: 10 } };
    expect(paletteDistance(a, a)).toBe(0); expect(paletteDistance(a, b)).toBe(0);
    const c = { x: { L: 0.8, C: 0.05, h: 40 }, y: { L: 0.4, C: 0.1, h: 220 } };
    expect(paletteDistance(a, c)).toBeCloseTo(paletteDistance(c, a), 12);
    expect(paletteDistance(a, c)).toBeGreaterThan(0);
  });
  test('rerollFloor is lower for small palettes', () => expect(rerollFloor(2)).toBeLessThan(rerollFloor(8)));
});

describe('avoid', () => {
  test('avoid re-seeds', () => {
    const first = generate(rule, star, 1);
    const again = generate(rule, star, 1, { avoid: [pal(first)] });
    expect(again.seed).not.toBe(1);
    expect(paletteDistance(pal(again), pal(first))).toBeGreaterThanOrEqual(rerollFloor(star.slots.length));
  });
  test('avoid returns the used seed', () => {
    const first = generate(rule, star, 4);
    const again = generate(rule, star, 4, { avoid: [pal(first)] });
    expect(generate(rule, star, again.seed).colours).toEqual(again.colours);
  });
  test('avoid with nothing close keeps the seed', () => {
    const far = { a: { L: 0.5, C: 0.3, h: 300 } };
    expect(generate(rule, star, 9, { avoid: [far] }).seed).toBe(9);
  });
});

describe('proposeColour', () => {
  const current: Record<string, OKLCH> = { g: { L: 0.9, C: 0.01, h: 30 }, a: { L: 0.3, C: 0.1, h: 30 }, b: { L: 0.6, C: 0.1, h: 60 } };
  test('proposeColour near by default', () => {
    for (let s = 1; s <= 50; s++) {
      const c = proposeColour(rule, current, undefined, s);
      expect(Math.min(circDist(c.h, 30), circDist(c.h, 60))).toBeLessThanOrEqual(70 + 1e-6);
    }
  });
  test('proposeColour far on request', () => {
    for (let s = 1; s <= 50; s++) {
      const c = proposeColour(rule, current, undefined, s, { far: true });
      expect(Math.min(circDist(c.h, 30), circDist(c.h, 60))).toBeGreaterThanOrEqual(120);
    }
  });
  test('proposeColour keeps the gap', () => {
    const cur: Record<string, OKLCH> = { g: { L: 0.9, C: 0.01, h: 30 }, a: { L: 0.25, C: 0.1, h: 30 } };
    for (let s = 1; s <= 20; s++) {
      const c = proposeColour(rule, cur, undefined, s);
      expect(Math.min(...Object.values(cur).map(o => Math.abs(o.L - c.L)))).toBeGreaterThanOrEqual(0.2 - 1e-9);
    }
  });
});
