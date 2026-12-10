import { describe, expect, test } from 'vitest';
import { parseMaterial, sameMaterial, MARBLE_DEFAULT } from '../../src/editor/material';
import { GREY_CUBE, parseRecipe, type Recipe } from '../../src/editor/recipe';
import {
  parseTerrazzo, setChip, setTerrazzo, TERRAZZO_DEFAULT, TERRAZZO_PRESETS, terrazzoPresetOf, type Terrazzo,
} from '../../src/editor/terrazzo';

const t0 = (): Terrazzo => structuredClone(TERRAZZO_DEFAULT);
const withTz = (t: Terrazzo = t0()) => ({ ...GREY_CUBE, material: t });

describe('parseTerrazzo', () => {
  test('the default and every preset parse to themselves', () => {
    expect(parseTerrazzo(TERRAZZO_DEFAULT)).toEqual(TERRAZZO_DEFAULT);
    for (const p of Object.values(TERRAZZO_PRESETS)) {
      const t = { ...structuredClone(p), type: 'terrazzo', seed: 5 };
      expect(parseTerrazzo(t)).toEqual(t);
    }
  });
  test.each([
    ['size too small', { sizeMm: 0.5 }], ['gap too big', { gapMm: 11 }], ['density past 1', { density: 1.1 }],
    ['relief past −1', { relief: -1.5 }], ['poured not a boolean', { poured: 1 }], ['one chip', { chips: [TERRAZZO_DEFAULT.chips[0]] }],
    ['five chips', { chips: [...TERRAZZO_DEFAULT.chips, ...TERRAZZO_DEFAULT.chips] }],
    ['marble chip without a preset', { chips: [{ colour: '#ffffff', share: 1, source: 'marble' }, TERRAZZO_DEFAULT.chips[0]] }],
    ['unknown marble preset', { chips: [{ colour: '#ffffff', share: 1, source: 'marble', marble: 'nope' }, TERRAZZO_DEFAULT.chips[0]] }],
    ['zero share', { chips: [{ colour: '#ffffff', share: 0, source: 'colour' }, TERRAZZO_DEFAULT.chips[0]] }],
    ['bad binder colour', { binder: { ...TERRAZZO_DEFAULT.binder, colour: 'grey' } }],
  ])('refuses %s', (_n, patch) => expect(parseTerrazzo({ ...TERRAZZO_DEFAULT, ...patch })).toBeNull());
  test('relief is signed', () => expect(parseTerrazzo({ ...TERRAZZO_DEFAULT, relief: -0.5 })?.relief).toBe(-0.5));
  test('parseMaterial takes terrazzo; a recipe round-trips it', () => {
    expect(parseMaterial(TERRAZZO_DEFAULT)).toEqual({ material: TERRAZZO_DEFAULT });
    expect(parseMaterial({ ...TERRAZZO_DEFAULT, sizeMm: -1 })).toEqual({ error: 'bad material' });
    const r = parseRecipe(JSON.parse(JSON.stringify(withTz())));
    expect('recipe' in r && r.recipe.material).toEqual(TERRAZZO_DEFAULT);
  });
  test('sameMaterial across types and fields', () => {
    expect(sameMaterial(t0(), t0())).toBe(true);
    expect(sameMaterial(t0(), MARBLE_DEFAULT)).toBe(false);
    expect(sameMaterial(t0(), { ...t0(), scatter: 0.5 })).toBe(false);
    expect(sameMaterial(t0(), { ...t0(), chips: t0().chips.map((c, i) => (i === 1 ? { ...c, share: 0.9 } : c)) })).toBe(false);
  });
  test('presets: the preset is recognised, any edit is custom', () => {
    const t = { ...structuredClone(TERRAZZO_PRESETS.granite), type: 'terrazzo' as const, seed: 9 };
    expect(terrazzoPresetOf(t)).toBe('granite');
    expect(terrazzoPresetOf({ ...t, polish: 0.1 })).toBeNull();
  });
});

describe('editing', () => {
  test('setTerrazzo patches, keeps the rest, and refuses out-of-range numbers', () => {
    const out = setTerrazzo(withTz(), { density: 0.3, binder: { holes: 0.9 } });
    if (!('recipe' in out) || out.recipe.material?.type !== 'terrazzo') throw new Error('refused');
    expect(out.recipe.material.density).toBe(0.3);
    expect(out.recipe.material.binder).toEqual({ ...TERRAZZO_DEFAULT.binder, holes: 0.9 });
    expect(setTerrazzo(withTz(), { sizeMm: 100 })).toEqual({ error: '1–60 mm' });
    expect(setTerrazzo(withTz(), { gapMm: -1 })).toEqual({ error: '0–10 mm' });
  });
  test('setChip adds up to 4, removes down to 2, and switching source fills or drops the marble', () => {
    let r: Recipe = withTz();
    const tzOf = (o: ReturnType<typeof setChip>): Terrazzo => { if (!('recipe' in o)) throw new Error(o.error); r = o.recipe; return o.recipe.material as Terrazzo; };
    expect(tzOf(setChip(r, 3, {})).chips).toHaveLength(4);
    expect(setChip(r, 4, {})).toEqual({ error: 'at most 4 chips' });
    tzOf(setChip(r, 3, null)); tzOf(setChip(r, 2, null));
    expect(setChip(r, 0, null)).toEqual({ error: 'at least 2 chips' });
    expect(tzOf(setChip(r, 0, { source: 'marble' })).chips[0]).toMatchObject({ source: 'marble', marble: 'carrara' });
    expect(tzOf(setChip(r, 0, { source: 'tile' })).chips[0].marble).toBeUndefined();
  });
});
