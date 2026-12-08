// Tests from the final whole-branch review (C1, I1–I5).
import { describe, expect, test } from 'vitest';
import { generate, PaletteInputError } from '../../src/palette/generate';
import { circDist, familyCentres, familyCount } from '../../src/palette/hues';
import { resolveRuleSet } from '../../src/palette/ruleset';
import { RULESET_BY_ID } from '../../src/palette/rulesets/index';
import { layerRng } from '../../src/palette/rng';
import type { PlacementInfo } from '../../src/palette/types';
import { star, testRule } from './fixtures';

const rule = testRule();

describe('review fixes', () => {
  test('C1: built-in object names as slot ids are rejected by name', () => {
    for (const id of ['constructor', '__proto__', 'toString']) {
      const p: PlacementInfo = { slots: [{ id, area: 0.6, pieceSize: 10 }, { id: 'b', area: 0.4, pieceSize: 10 }], adjacency: [] };
      expect(() => generate(rule, p, 1)).toThrow(PaletteInputError);
      expect(() => generate(rule, p, 1)).toThrow(id);
    }
  });
  test('I1: a non-finite locked colour is rejected by slot', () => {
    expect(() => generate(rule, star, 1, { locked: { s1: { L: NaN, C: 0.1, h: 0 } } })).toThrow(/s1/);
  });
  test('I1: hueFamilies NaN behaves as not given', () => {
    expect(generate(rule, star, 3, { hueFamilies: NaN })).toEqual(generate(rule, star, 3));
  });
  test('I1: accentLoudness NaN falls back to the default', () => {
    expect(generate(rule, star, 3, { accentLoudness: NaN })).toEqual(generate(rule, star, 3));
  });
  test('I2: locking the ground keeps it the ground', () => {
    const first = generate(rule, star, 2);
    const res = generate(rule, star, 5, { locked: { ground: first.colours.ground.oklch } });
    expect(res.ground).toBe('ground');
  });
  test('I2: locking the accent keeps it the accent', () => {
    const p: PlacementInfo = { ...star, slots: star.slots.map(s => s.id === 's4' ? { ...s, area: 0.03 } : s) };
    const first = generate(rule, p, 2);
    expect(first.accents).toEqual(['s4']);
    expect(generate(rule, p, 5, { locked: { s4: first.colours.s4.oklch } }).accents).toEqual(['s4']);
  });
  test('I3: locked hues merge into families and the rule still adds its own', () => {
    const r3 = testRule({ hues: { families: { strict: [3, 3], loose: [1, 4] }, spacing: 'free', familyWidth: { strict: 12, loose: 30 } } });
    const locked = Object.fromEntries(['s1', 's2', 's3', 's4'].map((id, i) => [id, { L: i % 2 ? 0.3 : 0.6, C: 0.1, h: 40 + i * 2 }]));
    let spread = 0;
    for (let s = 1; s <= 50; s++) {
      const res = generate(r3, star, s, { locked, accent: false });
      if (['s5', 's6'].some(id => circDist(res.colours[id].oklch.h, 43) > 25)) spread++;
    }
    // 35, not 40: the mineral envelope warms dark yellows toward umber, nearer the locked orange
    expect(spread).toBeGreaterThanOrEqual(35);
  });
  test('I4: farFamily cap holds and split never duplicates a family', () => {
    const r = resolveRuleSet(RULESET_BY_ID['high-fire-five'], 0);
    for (let s = 1; s <= 300; s++) for (const growth of [false, true]) {
      const c = familyCentres(5, r, growth, [], layerRng(s, 'h'));
      expect(c.filter(h => circDist(h, c[0]) >= 150).length).toBeLessThanOrEqual(1);
      for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) expect(circDist(c[i], c[j])).toBeGreaterThanOrEqual(20);
    }
  });
  test('I5: hueFamilies clamps to the loose range, not the wildness-resolved one', () => {
    const r = resolveRuleSet(testRule({ hues: { families: { strict: [2, 3], loose: [1, 4] }, spacing: 'free', familyWidth: { strict: 12, loose: 30 } } }), 0);
    expect(familyCount(r, 10, 4, layerRng(1, 'h'))).toBe(4);
    expect(familyCount(r, 10, 9, layerRng(1, 'h'))).toBe(4);
  });
});
