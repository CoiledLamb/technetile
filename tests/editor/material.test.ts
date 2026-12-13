import { describe, expect, test } from 'vitest';
import { linearColour, MARBLE_DEFAULT, MARBLE_PRESETS, parseMaterial, presetOf, sameMaterial, veinParams, type Marble } from '../../src/editor/material';
import { srgbToLinear } from '../../src/editor/srgb';

const ok = (m: unknown): Marble => {
  const r = parseMaterial(m);
  if ('error' in r || r.material === null) throw new Error('refused');
  return r.material as Marble;
};
const refused = (m: unknown): boolean => 'error' in parseMaterial(m);
const withField = (k: string, v: unknown): unknown => ({ ...MARBLE_DEFAULT, [k]: v });

describe('parseMaterial', () => {
  test('undefined is no material', () => expect(parseMaterial(undefined)).toEqual({ material: null }));
  test('the default parses to itself', () => expect(ok(MARBLE_DEFAULT)).toEqual(MARBLE_DEFAULT));
  test('default values are exact', () => {
    expect(MARBLE_DEFAULT).toEqual({
      type: 'marble', seed: 1, veins: 0.35, widthMm: 4, branching: 0.4, flowDeg: 30, alignment: 0.5, cloud: 0.4,
      grain: 0.3, contrast: 0.5, fracture: 0, wash: 0, streak: 0.3, swirl: 0, balance: 0.5, busy: 0.54, variation: 0.4, finish: 'polished', colours: { base: '#dcd9d3', vein: '#82807d', fine: '#a9a8a5' },
    });
  });
  test.each([
    ['seed', [0, 2 ** 32 - 1], [-1, 2 ** 32, 1.5]],
    ['veins', [0, 1], [-0.01, 1.01]],
    ['branching', [0, 1], [-0.01, 1.01]],
    ['alignment', [0, 1], [-0.01, 1.01]],
    ['cloud', [0, 1], [-0.01, 1.01]],
    ['grain', [0, 1], [-0.01, 1.01]],
    ['contrast', [0, 1], [-0.01, 1.01]],
    ['fracture', [0, 1], [-0.01, 1.01]],
    ['wash', [0, 1], [-0.01, 1.01]],
    ['streak', [0, 1], [-0.01, 1.01]],
    ['swirl', [0, 1], [-0.01, 1.01]],
    ['balance', [0, 1], [-0.01, 1.01]],
    ['busy', [0, 1], [-0.01, 1.01]],
    ['variation', [0, 1], [-0.01, 1.01]],
    ['widthMm', [0.2, 40], [0.19, 40.1]],
    ['flowDeg', [0, 179.99], [-0.01, 180]],
  ] as const)('%s: ends accepted, just outside refused', (k, good, bad) => {
    for (const v of good) expect(refused(withField(k, v))).toBe(false);
    for (const v of bad) expect(refused(withField(k, v))).toBe(true);
    expect(refused(withField(k, NaN))).toBe(true);
    expect(refused(withField(k, '1'))).toBe(true);
  });
  test('the later fields (grain … swirl) may be absent, reading as the default', () => {
    const { grain: _g, contrast: _c, fracture: _b, wash: _w, streak: _s, swirl: _sw, balance: _ba, busy: _bu, variation: _va, ...old } = MARBLE_DEFAULT;
    expect(ok({ ...old, grain: undefined })).toEqual(MARBLE_DEFAULT);
    expect(ok(old)).toEqual(MARBLE_DEFAULT);
  });
  test('colours must be # plus six hex digits; upper case is lowered', () => {
    for (const c of ['#abc', 'abcdef', '#abcdeg', '#abcdef0', 7]) {
      expect(refused({ ...MARBLE_DEFAULT, colours: { ...MARBLE_DEFAULT.colours, vein: c } })).toBe(true);
    }
    expect(ok({ ...MARBLE_DEFAULT, colours: { ...MARBLE_DEFAULT.colours, base: '#ABCDEF' } }).colours.base).toBe('#abcdef');
  });
  test('tones: 2–8 colours, lowered; absent stays absent; anything else is refused', () => {
    expect(ok({ ...MARBLE_DEFAULT, tones: ['#000000', '#FFFFFF'] }).tones).toEqual(['#000000', '#ffffff']);
    expect('tones' in ok(MARBLE_DEFAULT)).toBe(false);
    for (const t of [[], ['#000000'], new Array(9).fill('#000000'), ['#000000', 'red'], '#000000']) {
      expect(refused({ ...MARBLE_DEFAULT, tones: t })).toBe(true);
    }
  });
  test('tones take part in sameness', () => {
    expect(sameMaterial({ ...MARBLE_DEFAULT, tones: ['#000000', '#ffffff'] }, MARBLE_DEFAULT)).toBe(false);
    expect(sameMaterial({ ...MARBLE_DEFAULT, tones: ['#000000', '#ffffff'] }, { ...MARBLE_DEFAULT, tones: ['#000000', '#ffffff'] })).toBe(true);
  });
  test('unknown type, bad finish, null, missing colours are refused', () => {
    expect(refused({ ...MARBLE_DEFAULT, type: 'wood' })).toBe(true);
    expect(refused({ ...MARBLE_DEFAULT, finish: 'matte' })).toBe(true);
    expect(refused(null)).toBe(true);
    const { colours: _c, ...rest } = MARBLE_DEFAULT;
    expect(refused(rest)).toBe(true);
  });
});

describe('helpers', () => {
  test('linearColour clamps to 30–240 before linearising', () => {
    const lo = srgbToLinear(30 / 255), hi = srgbToLinear(240 / 255);
    expect(linearColour('#000000')).toEqual([lo, lo, lo]);
    expect(linearColour('#ffffff')).toEqual([hi, hi, hi]);
    expect(linearColour('#808080')[0]).toBeCloseTo(srgbToLinear(128 / 255), 12);
  });
  test('sameMaterial compares by value', () => {
    expect(sameMaterial(null, null)).toBe(true);
    expect(sameMaterial(MARBLE_DEFAULT, null)).toBe(false);
    expect(sameMaterial(MARBLE_DEFAULT, structuredClone(MARBLE_DEFAULT))).toBe(true);
    expect(sameMaterial(MARBLE_DEFAULT, { ...MARBLE_DEFAULT, colours: { ...MARBLE_DEFAULT.colours, fine: '#000000' } })).toBe(false);
  });
  test('veinParams picks the network fields', () => {
    expect(veinParams(MARBLE_DEFAULT)).toEqual({ seed: 1, veins: 0.35, widthMm: 4, branching: 0.4 });
  });
});

describe('presets', () => {
  test('every preset parses, and is found again whatever the seed and flow', () => {
    for (const [name, p] of Object.entries(MARBLE_PRESETS)) {
      const m = ok({ ...p, type: 'marble', seed: 42, flowDeg: 12 });
      expect(presetOf(m)).toBe(name);
    }
  });
  test('the default and an edited preset are custom', () => {
    expect(presetOf(MARBLE_DEFAULT)).toBeNull();
    expect(presetOf({ ...MARBLE_PRESETS.carrara, type: 'marble', seed: 1, flowDeg: 0, veins: 0.46 })).toBeNull();
  });
});
