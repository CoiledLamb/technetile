import { describe, expect, test } from 'vitest';
import { assignHues, circDist, familyCentres, familyCount } from '../../src/palette/hues';
import { resolveRuleSet } from '../../src/palette/ruleset';
import { layerRng } from '../../src/palette/rng';
import { testRule } from './fixtures';

const R = (over: Record<string, unknown> = {}) => resolveRuleSet(testRule(over), 0);
const fam = (strict: [number, number], spacing = 'free', extra: Record<string, unknown> = {}) =>
  R({ hues: { families: { strict, loose: [1, 5] }, spacing, familyWidth: { strict: 12, loose: 30 }, ...extra } });

describe('hues', () => {
  test('hueFamilies clamps', () => {
    const r = fam([1, 4]);
    expect(familyCount(r, 10, 9, layerRng(1, 'h'))).toBe(5); // the loose maximum (spec §4.3)
    expect(familyCount(r, 10, 0, layerRng(1, 'h'))).toBe(1);
    expect(familyCount(r, 2, 4, layerRng(1, 'h'))).toBe(2);
  });
  test('growth chain', () => {
    const r = fam([1, 4]);
    for (let s = 1; s <= 500; s++) {
      const c = familyCentres(3, r, true, [], layerRng(s, 'h'));
      expect(c).toHaveLength(3);
      for (let i = 0; i < c.length; i++) expect(Math.min(...c.filter((_, j) => j !== i).map(o => circDist(o, c[i])))).toBeLessThanOrEqual(70 + 1e-9);
    }
  });
  test('far family only at max', () => {
    const r = fam([1, 4], 'opposed');
    for (let s = 1; s <= 300; s++) {
      const c3 = familyCentres(3, r, true, [], layerRng(s, 'h'));
      for (const a of c3) for (const b of c3) expect(circDist(a, b)).toBeLessThan(150);
      const c4 = familyCentres(4, r, true, [], layerRng(s, 'h'));
      expect(circDist(c4[3], c4[0])).toBeGreaterThanOrEqual(150);
      for (const x of c4.slice(1, 3)) expect(circDist(x, c4[0])).toBeLessThan(150);
    }
  });
  test('free spacing is ≥ 40° apart', () => {
    const r = fam([1, 5]);
    for (let s = 1; s <= 300; s++) {
      const c = familyCentres(5, r, false, [], layerRng(s, 'h'));
      for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) expect(circDist(c[i], c[j])).toBeGreaterThanOrEqual(40 - 1e-9);
    }
  });
  test('hueRange keeps families inside it', () => {
    const r = fam([1, 3], 'analogous', { range: [20, 80] });
    for (let s = 1; s <= 500; s++) for (const g of [true, false]) {
      for (const h of familyCentres(3, r, g, [], layerRng(s, 'h'))) { expect(h).toBeGreaterThanOrEqual(20); expect(h).toBeLessThanOrEqual(80); }
    }
  });
  test('existing hues count as families', () => {
    const c = familyCentres(2, fam([1, 4]), true, [100], layerRng(3, 'h'));
    expect(c[0]).toBe(100); expect(c).toHaveLength(2);
  });
  test('familyWidth respected', () => {
    const rng = layerRng(4, 'h'), centres = [10, 200];
    const h = assignHues(['a', 'b', 'c', 'd', 'e'], centres, 12, rng);
    for (const v of Object.values(h)) expect(Math.min(...centres.map(c => circDist(c, v.hue)))).toBeLessThanOrEqual(12 + 1e-9);
    expect(new Set(Object.values(h).map(v => v.family)).size).toBe(2);
  });
});
