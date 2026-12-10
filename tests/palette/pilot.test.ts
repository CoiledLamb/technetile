// Changes from the 2026-12-08 reference pilot (spec §14): far second families, a coloured-ground set.
import { describe, expect, test } from 'vitest';
import { circDist, familyCentres } from '../../src/palette/hues';
import { resolveRuleSet, RuleSetError } from '../../src/palette/ruleset';
import { layerRng } from '../../src/palette/rng';
import { generate } from '../../src/palette/generate';
import { RULESET_BY_ID } from '../../src/palette/rulesets';
import { star, testRule } from './fixtures';

const base = { families: { strict: [2, 2], loose: [1, 4] }, spacing: 'free', familyWidth: { strict: 12, loose: 30 } };
describe('hues.farSecond', () => {
  test('farSecond 1 puts the second family 100–180° from the first (growth on)', () => {
    const r = resolveRuleSet(testRule({ hues: { ...base, farSecond: 1 } }), 0);
    for (let s = 1; s <= 100; s++) { const c = familyCentres(2, r, true, [], layerRng(s, 'h')); expect(circDist(c[0], c[1])).toBeGreaterThanOrEqual(100); }
  });
  test('farSecond 0 keeps the near growth chain (≤ 70°)', () => {
    const r = resolveRuleSet(testRule({ hues: { ...base, farSecond: 0 } }), 0);
    for (let s = 1; s <= 100; s++) { const c = familyCentres(2, r, true, [], layerRng(s, 'h')); expect(circDist(c[0], c[1])).toBeLessThanOrEqual(70 + 1e-9); }
  });
  test('farSecond 0.5 gives a mix', () => {
    const r = resolveRuleSet(testRule({ hues: { ...base, farSecond: 0.5 } }), 0);
    let far = 0; for (let s = 1; s <= 200; s++) { const c = familyCentres(2, r, true, [], layerRng(s, 'h')); if (circDist(c[0], c[1]) >= 100) far++; }
    expect(far).toBeGreaterThan(60); expect(far).toBeLessThan(140);
  });
  test('the far cap still holds', () => {
    const r = resolveRuleSet(testRule({ hues: { ...base, farSecond: 1 }, caps: { farFamily: 0 } }), 0);
    for (let s = 1; s <= 50; s++) { const c = familyCentres(2, r, true, [], layerRng(s, 'h')); expect(circDist(c[0], c[1])).toBeLessThan(150); }
  });
  test('validation rejects a value outside 0–1', () => expect(() => testRule({ hues: { ...base, farSecond: 2 } })).toThrow(RuleSetError));
});

describe('coloured field', () => {
  test('ground is mid lightness and coloured', () => {
    const r = RULESET_BY_ID['coloured-field'];
    for (let s = 1; s <= 50; s++) { const res = generate(r, star, s); const g = res.colours[res.ground].oklch; expect(g.L).toBeGreaterThan(0.5); expect(g.L).toBeLessThan(0.72); expect(g.C).toBeGreaterThanOrEqual(0.04); }
  });
});
