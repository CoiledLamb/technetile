import { describe, expect, test } from 'vitest';
import { pickGround } from '../../src/palette/ground';
import { assignLightness, effectiveMinDL, findGaps } from '../../src/palette/lightness';
import { resolveRuleSet } from '../../src/palette/ruleset';
import { layerRng } from '../../src/palette/rng';
import { MID_BANDS, type PlacementInfo } from '../../src/palette/types';
import { bare, checker2, chips, clique4, runningBond3, star, testRule } from './fixtures';

const Ls = (o: Record<string, { L: number }>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.L]));
const run = (p: PlacementInfo, r = resolveRuleSet(testRule(), 0), seed = 1) => {
  const g = pickGround(p, new Set());
  return { g, out: assignLightness(p, r, g, new Set(), {}, layerRng(seed, 'L')), r };
};

describe('ground', () => {
  test('ground is the largest area', () => expect(pickGround(star, new Set())).toBe('ground'));
  test('tie goes to longer edges', () => {
    const p: PlacementInfo = { slots: [{ id: 'a', area: 0.4, pieceSize: 1 }, { id: 'b', area: 0.4, pieceSize: 1 }, { id: 'c', area: 0.2, pieceSize: 1 }],
      adjacency: [{ a: 'a', b: 'c', length: 10 }, { a: 'b', b: 'c', length: 50 }] };
    expect(pickGround(p, new Set())).toBe('b');
  });
  test('tie then slot order', () => expect(pickGround(checker2, new Set())).toBe('a'));
  test('separator is never the ground', () => {
    const p: PlacementInfo = { slots: [{ id: 'g', area: 0.9, pieceSize: 1, role: 'separator' }, { id: 'f', area: 0.1, pieceSize: 1 }], adjacency: [] };
    expect(pickGround(p, new Set())).toBe('f');
  });
  test('locked slot is not the ground unless named', () => {
    expect(pickGround(star, new Set(['ground']))).not.toBe('ground');
    expect(pickGround(star, new Set(['ground']), 'ground')).toBe('ground');
  });
});

describe('lightness', () => {
  test('zero areas', () => {
    const { g, out, r } = run(bare);
    expect(g).toBe('x');
    expect(new Set(Object.values(out).map(v => v.band)).size).toBeGreaterThanOrEqual(2);
    expect(findGaps(bare, Ls(out), r)).toEqual([]);
  });
  test('strict star meets every gap', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const { out, r } = run(star, undefined, seed);
      expect(findGaps(star, Ls(out), r)).toEqual([]);
      expect(out.ground.band).toBe('light');
    }
  });
  test('impossible clique reports exactly the failing pairs', () => {
    const rule = testRule({ bands: { light: { strict: [0.85, 0.95], loose: [0.8, 0.96] }, dark: { strict: [0.2, 0.3], loose: [0.15, 0.35] } }, neighbours: { minDL: { strict: 0.3, loose: 0.2 } } });
    const { out, r } = run(clique4, resolveRuleSet(rule, 0));
    const L = Ls(out), gaps = findGaps(clique4, L, r);
    expect(gaps.length).toBeGreaterThan(0);
    for (const g of gaps) expect(g.dL).toBeLessThan(g.required);
    const expected = clique4.adjacency.filter(e => Math.abs(L[e.a] - L[e.b]) < 0.3).map(e => `${e.a}-${e.b}`).sort();
    expect(gaps.map(g => `${g.a}-${g.b}`).sort()).toEqual(expected);
  });
  test('small pieces relax the gap', () => {
    const r = resolveRuleSet(testRule(), 0);
    expect(effectiveMinDL(chips.slots[0], chips.slots[1], r)).toBeCloseTo(0.1, 12);
    expect(effectiveMinDL(checker2.slots[0], checker2.slots[1], r)).toBe(0.2);
  });
  test('separator ground-like sits in the ground band', () => {
    const { out } = run(runningBond3);
    expect(out.grout.band).toBe(out.field.band);
  });
  test('separator dark sits in the darkest listed band', () => {
    const { out } = run(runningBond3, resolveRuleSet(testRule({ separator: 'dark' }), 0));
    expect(out.grout.band).toBe('dark');
  });
  test('grout never appears in findGaps', () => {
    const p: PlacementInfo = { ...runningBond3, adjacency: [...runningBond3.adjacency, { a: 'field', b: 'grout', length: 999 }] };
    const r = resolveRuleSet(testRule(), 0);
    expect(findGaps(p, { field: 0.9, half: 0.3, grout: 0.9 }, r)).toEqual([]);
  });
  test('mids cap', () => {
    const rule = testRule({ mids: { strict: [0, 0], loose: [0, 2] } });
    for (let seed = 1; seed <= 20; seed++) {
      const { out } = run(star, resolveRuleSet(rule, 0), seed);
      expect(Object.values(out).filter(v => MID_BANDS.includes(v.band)).length).toBe(0);
    }
  });
  test('band caps', () => {
    const rule = testRule({ caps: { dark: 1 } });
    for (let seed = 1; seed <= 20; seed++) {
      const { out } = run(star, resolveRuleSet(rule, 0), seed);
      expect(Object.values(out).filter(v => v.band === 'dark').length).toBeLessThanOrEqual(1);
    }
  });
  test('locked slot keeps its L', () => {
    const r = resolveRuleSet(testRule(), 0);
    const out = assignLightness(star, r, 'ground', new Set(), { s1: { L: 0.5, C: 0.1, h: 10 } }, layerRng(1, 'L'));
    expect(out.s1.L).toBe(0.5);
  });
  test('every L lies inside its band', () => {
    const r = resolveRuleSet(testRule(), 0);
    for (let seed = 1; seed <= 30; seed++) {
      const { out } = run(star, r, seed);
      for (const v of Object.values(out)) { const b = r.bands[v.band]!; expect(v.L).toBeGreaterThanOrEqual(b[0] - 1e-12); expect(v.L).toBeLessThanOrEqual(b[1] + 1e-12); }
    }
  });
});
