import { describe, expect, test } from 'vitest';
import { accentLightness, assignChroma, pickAccents } from '../../src/palette/chroma';
import { resolveRuleSet } from '../../src/palette/ruleset';
import { layerRng } from '../../src/palette/rng';
import type { PlacementInfo } from '../../src/palette/types';
import { checker2, star, testRule } from './fixtures';

const r = resolveRuleSet(testRule(), 0);
const starSmall4: PlacementInfo = { ...star, slots: star.slots.map(s => s.id === 's4' ? { ...s, area: 0.03 } : s) };

describe('accent and chroma', () => {
  test('accent is the smallest slot', () => {
    expect(pickAccents(starSmall4, r, 'ground', true, new Set(), layerRng(1, 'a')).accents).toEqual(['s4']);
  });
  test('loudness raises accent chroma', () => {
    const lo = assignChroma(['ground', 's1', 's4'], r, 'ground', ['s4'], 0, layerRng(1, 'c'));
    const hi = assignChroma(['ground', 's1', 's4'], r, 'ground', ['s4'], 1, layerRng(1, 'c'));
    expect(hi.s4).toBeGreaterThan(lo.s4);
    expect(lo.s4).toBeCloseTo(0.12, 12); expect(hi.s4).toBeCloseTo(0.2, 12);
  });
  test('accent off forces nothing', () => {
    const { accents } = pickAccents(starSmall4, r, 'ground', false, new Set(), layerRng(1, 'a'));
    expect(accents).toEqual([]);
    const c = assignChroma(star.slots.map(s => s.id), r, 'ground', accents, 0.5, layerRng(1, 'c'));
    for (const [id, v] of Object.entries(c)) if (id !== 'ground') { expect(v).toBeGreaterThanOrEqual(r.body[0]); expect(v).toBeLessThanOrEqual(r.body[1]); }
    expect(c.ground).toBeLessThanOrEqual(r.groundChroma[1]);
  });
  test('two slots → no accent + note', () => {
    const res = pickAccents(checker2, r, 'a', true, new Set(), layerRng(1, 'a'));
    expect(res.accents).toEqual([]); expect(res.note).toBe('too few slots for an accent');
  });
  test('a locked slot can stay the accent (it keeps its colour)', () => {
    expect(pickAccents(starSmall4, r, 'ground', true, new Set(['s4']), layerRng(1, 'a')).accents).toEqual(['s4']);
  });
  test('accent lightness sits in its band and away from neighbours', () => {
    const placed = { ground: 0.9, s3: 0.25, s5: 0.25 };
    const L = accentLightness(starSmall4, r, 's4', placed, layerRng(1, 'a'));
    expect(L).toBeGreaterThanOrEqual(0.55); expect(L).toBeLessThanOrEqual(0.65);
  });
});
