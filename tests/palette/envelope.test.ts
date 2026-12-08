// Gemini review items 3–6: tinted whites, hue envelope, far second only on neutral grounds, clays.
import { describe, expect, test } from 'vitest';
import { mineralEnvelope } from '../../src/palette/envelope';
import { generate } from '../../src/palette/generate';
import { resolveRuleSet } from '../../src/palette/ruleset';
import { RULESETS, RULESET_BY_ID } from '../../src/palette/rulesets';
import { circDist } from '../../src/palette/hues';
import { star, runningBond3, chips, testRule } from './fixtures';

describe('mineral envelope', () => {
  test('light purple/magenta goes quiet', () => expect(mineralEnvelope({ L: 0.7, C: 0.12, h: 320 }).C).toBeLessThanOrEqual(0.04 + 1e-9));
  test('dark purple keeps its chroma', () => expect(mineralEnvelope({ L: 0.36, C: 0.1, h: 320 })).toEqual({ L: 0.36, C: 0.1, h: 320 }));
  test('light pink is capped', () => expect(mineralEnvelope({ L: 0.78, C: 0.12, h: 5 }).C).toBeLessThanOrEqual(0.06 + 1e-9));
  test('dark yellow warms toward umber instead of olive', () => { const c = mineralEnvelope({ L: 0.42, C: 0.09, h: 100 }); expect(c.h).toBeLessThan(100); expect(c.h).toBeGreaterThanOrEqual(55); });
  test('light colours never go neon', () => expect(mineralEnvelope({ L: 0.75, C: 0.2, h: 200 }).C).toBeLessThanOrEqual(0.14 + 1e-9));
  test('ordinary colours pass unchanged', () => expect(mineralEnvelope({ L: 0.5, C: 0.08, h: 250 })).toEqual({ L: 0.5, C: 0.08, h: 250 }));
  test('no authored roll has a light, loud purple', () => {
    for (const r of RULESETS) for (const p of [star, chips]) for (let s = 1; s <= 40; s++) for (const c of Object.values(generate(r, p, s).colours)) {
      const { L, C, h } = c.oklch; if (h >= 295 && h <= 345 && L > 0.46) expect(C).toBeLessThanOrEqual(0.045);
    }
  });
  test('the option turns it off', () => {
    const rule = testRule({ hues: { families: { strict: [1, 1], loose: [1, 1] }, spacing: 'free', familyWidth: { strict: 2, loose: 2 }, range: [318, 322] }, chroma: { body: { strict: [0.12, 0.13], loose: [0.12, 0.13] } } });
    const on = generate(rule, chips, 1), off = generate(rule, chips, 1, { mineralEnvelope: false });
    expect(Object.values(off.colours).some(c => c.oklch.L > 0.5 && c.oklch.C > 0.1)).toBe(true);
    expect(Object.values(on.colours).some(c => c.oklch.L > 0.5 && c.oklch.C > 0.05)).toBe(false);
  });
});

describe('tinted white grounds', () => {
  test('light-ground sets put the ground at L ≥ 0.89 with a slight tint', () => {
    for (const id of ['one-ink', 'ink-and-kin', 'high-fire-five', 'bimodal-mosaic']) for (let s = 1; s <= 30; s++) {
      const res = generate(RULESET_BY_ID[id], star, s), g = res.colours[res.ground].oklch;
      expect(g.L, id).toBeGreaterThanOrEqual(0.89); expect(g.C, id).toBeGreaterThanOrEqual(0.006); expect(g.C, id).toBeLessThanOrEqual(0.03);
    }
  });
});

describe('far second family only on neutral grounds', () => {
  test('resolve drops farSecond when the ground is coloured', () => {
    const base = { families: { strict: [2, 2], loose: [1, 4] }, spacing: 'free', familyWidth: { strict: 12, loose: 30 }, farSecond: 1 };
    expect(resolveRuleSet(testRule({ hues: base }), 0).farSecond).toBe(1);
    expect(resolveRuleSet(testRule({ hues: base, ground: { band: 'light', chroma: { strict: [0.05, 0.1], loose: [0.04, 0.12] } } }), 0).farSecond).toBe(0);
  });
});

describe('clays', () => {
  test('two-clay stays out of olive and reads as two clays', () => {
    for (const p of [star, runningBond3, chips]) for (let s = 1; s <= 40; s++) for (const [id, c] of Object.entries(generate(RULESET_BY_ID['two-clay'], p, s).colours)) {
      if (id === 'grout' || c.oklch.C < 0.03) continue;
      expect(c.oklch.h).toBeLessThanOrEqual(75);
    }
  });
  test('near-white grounds tint cream or blue-white, never pink', () => {
    for (const id of ['one-ink', 'ink-and-kin', 'high-fire-five', 'bimodal-mosaic']) for (let s = 1; s <= 30; s++) {
      const res = generate(RULESET_BY_ID[id], star, s), g = res.colours[res.ground].oklch;
      expect(Math.min(circDist(g.h, 85), circDist(g.h, 250)), id).toBeLessThan(20);
    }
  });
});
