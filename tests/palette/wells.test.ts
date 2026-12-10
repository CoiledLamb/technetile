import { describe, expect, test } from 'vitest';
import { PIGMENT_WELLS, pullToWells } from '../../src/palette/wells';
import { circDist } from '../../src/palette/hues';
import { generate } from '../../src/palette/generate';
import { layerRng } from '../../src/palette/rng';
import { star, testRule } from './fixtures';

describe('pigment wells', () => {
  test('full pull lands every free centre within 15° of a well', () => {
    for (let s = 1; s <= 200; s++) {
      const rng = layerRng(s, 'w'), c = [rng() * 360, rng() * 360, rng() * 360];
      for (const h of pullToWells(c, 0, 1, layerRng(s, 'wells'))) expect(Math.min(...PIGMENT_WELLS.map(w => circDist(w.hue, h)))).toBeLessThanOrEqual(15 + 1e-9);
    }
  });
  test('locked centres (the first n) never move', () => {
    expect(pullToWells([333, 10, 120], 1, 1, layerRng(1, 'wells'))[0]).toBe(333);
  });
  test('strength 0 changes nothing', () => expect(pullToWells([10, 77, 300], 0, 0, layerRng(1, 'wells'))).toEqual([10, 77, 300]));
  test('pulled centres stay ≥ 20° apart when they can', () => {
    for (let s = 1; s <= 200; s++) {
      const c = pullToWells([100, 130, 160, 250], 0, 1, layerRng(s, 'wells'));
      for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) expect(circDist(c[i], c[j])).toBeGreaterThanOrEqual(20 - 1e-9);
    }
  });
  test('the pigmentWells option turns it off', () => {
    const withWells = testRule({ hues: { families: { strict: [2, 3], loose: [1, 4] }, spacing: 'free', familyWidth: { strict: 12, loose: 30 }, wells: 1 } });
    const without = testRule();
    expect(generate(withWells, star, 3, { pigmentWells: false })).toEqual(generate(without, star, 3));
  });
  test('purple is the rarest well', () => {
    const w = [...PIGMENT_WELLS].sort((a, b) => a.weight - b.weight);
    expect(w[0].name).toMatch(/manganese/);
  });
});

describe('neutral dark', () => {
  test('neutralDark makes up to N darkest-band slots near-black and near-neutral', async () => {
    const { resolveRuleSet } = await import('../../src/palette/ruleset');
    const rule = testRule({ neutralDark: 1, bands: { light: { strict: [0.85, 0.95], loose: [0.8, 0.96] }, mid: { strict: [0.58, 0.66], loose: [0.54, 0.7] }, dark: { strict: [0.34, 0.4], loose: [0.32, 0.44] } } });
    expect(resolveRuleSet(rule, 0).neutralDark).toBe(1);
    for (let s = 1; s <= 30; s++) {
      const res = generate(rule, star, s);
      const nd = Object.values(res.colours).filter(c => c.oklch.C <= 0.015 && c.oklch.L <= 0.31);
      expect(nd.length).toBeLessThanOrEqual(1);
    }
    let hits = 0;
    for (let s = 1; s <= 30; s++) if (Object.values(generate(rule, star, s).colours).some(c => c.oklch.C <= 0.015 && c.oklch.L <= 0.31)) hits++;
    expect(hits).toBeGreaterThanOrEqual(25);
  });
});

describe('wells weighting and neutral-dark limits', () => {
  test('purple gets fewer families than an even split', () => {
    let purple = 0, n = 0;
    for (let s = 1; s <= 400; s++) {
      const rng = layerRng(s, 'w');
      for (const h of pullToWells([rng() * 360, rng() * 360], 0, 1, layerRng(s, 'wells'))) { n++; if (circDist(h, 330) <= 15) purple++; }
    }
    expect(purple / n).toBeLessThan((1 / 6) * 0.75); // an even split over six wells would be 1/6
  });
  test('neutralDark never takes the only chromatic slot', () => {
    const p = { slots: [{ id: 'a', area: 0.5, pieceSize: 300 }, { id: 'b', area: 0.5, pieceSize: 300 }], adjacency: [{ a: 'a', b: 'b', length: 600 }] };
    for (let s = 1; s <= 20; s++) expect(generate(testRule({ neutralDark: 1, bands: { light: { strict: [0.85, 0.95], loose: [0.8, 0.96] }, dark: { strict: [0.34, 0.4], loose: [0.32, 0.44] } } }), p, s).colours.b.oklch.C).toBeGreaterThan(0.02);
  });
});
