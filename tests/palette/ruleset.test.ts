import { describe, expect, test } from 'vitest';
import { resolveRuleSet, RuleSetError, validateRuleSet } from '../../src/palette/ruleset';

export const bimodal = () => ({
  id: 'bimodal-mosaic', name: 'bimodal mosaic', about: 'light ground, dark pieces, one small loud light accent', version: 1,
  evidence: ['research §1.3', 'research §2.1'],
  ground: { band: 'light', chroma: { strict: [0, 0.02], loose: [0, 0.05] } },
  bands: { light: { strict: [0.88, 0.96], loose: [0.82, 0.97] }, dark: { strict: [0.22, 0.36], loose: [0.18, 0.45] } },
  mids: { strict: [0, 0], loose: [0, 2] },
  hues: { families: { strict: [2, 3], loose: [1, 4] }, spacing: 'free', familyWidth: { strict: 12, loose: 30 } },
  chroma: { body: { strict: [0.06, 0.12], loose: [0.02, 0.18] } },
  accent: { count: { strict: [1, 1], loose: [0, 2] }, band: 'mid-light', chroma: [0.12, 0.2] },
  neighbours: { minDL: { strict: 0.2, loose: 0.12 } },
  separator: 'ground-like',
});

describe('validateRuleSet', () => {
  test('validates the bimodal example', () => expect(validateRuleSet(bimodal()).id).toBe('bimodal-mosaic'));
  test('rejects unknown band', () => {
    const r: any = bimodal(); r.bands.medium = r.bands.light;
    expect(() => validateRuleSet(r)).toThrow(/bands\.medium/);
  });
  test('rejects strict outside loose', () => {
    const r: any = bimodal(); r.bands.light = { strict: [0.8, 0.96], loose: [0.82, 0.97] };
    expect(() => validateRuleSet(r)).toThrow(RuleSetError);
  });
  test('rejects a hex string anywhere', () => {
    const r: any = bimodal(); r.about = 'like #aabbcc';
    expect(() => validateRuleSet(r)).toThrow(/colour/);
  });
  test('rejects a 3-number array', () => {
    const r: any = bimodal(); r.ground.tint = [1, 2, 3];
    expect(() => validateRuleSet(r)).toThrow(/colour/);
  });
  test('rejects ground band not listed', () => {
    const r: any = bimodal(); r.ground.band = 'mid';
    expect(() => validateRuleSet(r)).toThrow(/ground\.band/);
  });
  test('accepts hues.range [20, 80]', () => {
    const r: any = bimodal(); r.hues.range = [20, 80];
    expect(validateRuleSet(r).hues.range).toEqual([20, 80]);
  });
  test('rejects families outside 1–5', () => {
    const r: any = bimodal(); r.hues.families = { strict: [2, 3], loose: [1, 6] };
    expect(() => validateRuleSet(r)).toThrow(/families/);
  });
});

describe('resolveRuleSet', () => {
  const r = validateRuleSet(bimodal());
  test('wildness 0 = strict, 1 = loose, 0.5 = midpoint', () => {
    expect(resolveRuleSet(r, 0).bands.light).toEqual([0.88, 0.96]);
    expect(resolveRuleSet(r, 1).bands.light).toEqual([0.82, 0.97]);
    const m = resolveRuleSet(r, 0.5);
    expect(m.bands.light![0]).toBeCloseTo(0.85, 12);
    expect(m.minDL).toBeCloseTo(0.16, 12);
    expect(resolveRuleSet(r, 1).minDL).toBeCloseTo(0.12, 12);
  });
  test('wildness clamps', () => {
    expect(resolveRuleSet(r, 7)).toEqual(resolveRuleSet(r, 1));
    expect(resolveRuleSet(r, -1)).toEqual(resolveRuleSet(r, 0));
  });
  test('layers are independent', () => {
    const s = resolveRuleSet(r, 0), h = resolveRuleSet(r, { hue: 1 });
    expect(h.families).toEqual([1, 4]); expect(h.familyWidth).toBe(30);
    expect({ ...h, families: s.families, familyWidth: s.familyWidth }).toEqual(s);
  });
  test('number = all five', () => {
    expect(resolveRuleSet(r, 0.5)).toEqual(resolveRuleSet(r, { ground: .5, lightness: .5, hue: .5, chroma: .5, contrast: .5 }));
  });
  test('defaults', () => {
    const s = resolveRuleSet(r, 0);
    expect(s.smallPiece).toEqual({ belowMm: 20, factor: 0.5 }); expect(s.minDE).toBe(0.04);
  });
});
