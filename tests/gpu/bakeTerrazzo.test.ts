import { afterAll, describe, expect, test } from 'vitest';
import { createBaker, type MapName } from '../../src/bake/baker';
import { linearColour } from '../../src/editor/material';
import { DEFAULT_SURFACE, type Surface } from '../../src/editor/surface';
import { TERRAZZO_DEFAULT, TERRAZZO_PRESETS, type Terrazzo } from '../../src/editor/terrazzo';
import type { Geometry } from '../../src/kernel';
import { builtOf, GREY_CUBE, MAP_NAMES, renderer, squareGrid, texel, withMaps, type Level } from './fixtures';

const baker = createBaker(renderer());
afterAll(() => { baker.dispose(); renderer().dispose(); renderer().forceContextLoss(); });

const T = 120_000;
const surf = (patch: Partial<Surface> = {}): Surface => ({ ...DEFAULT_SURFACE, extent: [1, 1], ...patch });
const tz = (patch: Partial<Terrazzo> = {}): Terrazzo => ({ ...structuredClone(TERRAZZO_DEFAULT), ...patch });
/** Chips white and binder black, nothing else in the binder: coverage reads straight off the albedo. */
const mask = (patch: Partial<Terrazzo> = {}): Terrazzo => tz({
  dust: 0, variation: 0, relief: 0,
  binder: { colour: '#000000', cloud: 0, grain: 0, holes: 0 },
  chips: [{ colour: '#ffffff', share: 1, source: 'colour' }, { colour: '#ffffff', share: 1, source: 'colour' }],
  ...patch,
});
const maxDiff = (a: Level, b: Level): number => { let m = 0; for (let i = 0; i < a.data.length; i++) m = Math.max(m, Math.abs(a.data[i] - b.data[i])); return m; };
const albedo = (t: Terrazzo | null, g: Geometry = squareGrid(600), s: Partial<Surface> = { groutMm: 0, bevelMm: 0 }, size: [number, number] = [128, 128]): Level =>
  withMaps(baker.bake({ built: builtOf({ ...GREY_CUBE, geometry: g }), surface: surf(s), sizePx: size, material: t }), m => m.read('albedo', 0));
const coverage = (l: Level): number => { let n = 0; for (let q = 0; q < l.w * l.h; q++) if (l.data[4 * q] > 0.4) n++; return n / (l.w * l.h); };

describe('baker: terrazzo', () => {
  test('without a material the maps are unchanged after a terrazzo bake', () => {
    const built = builtOf(GREY_CUBE);
    const read = (): Record<string, Level> => withMaps(baker.bake({ built, surface: surf(), sizePx: [64, 64] }), mp => {
      const out: Record<string, Level> = {};
      for (const map of MAP_NAMES) for (let k = 0; k <= 2; k++) out[`${map}${k}`] = mp.read(map, k);
      return out;
    });
    const before = read();
    withMaps(baker.bake({ built, surface: surf(), sizePx: [64, 64], material: tz({ relief: 0.5 }) }), () => {});
    const after = read();
    for (const key of Object.keys(before)) expect(maxDiff(before[key], after[key]), key).toBe(0);
  }, T);

  test('the same twice, another seed differs', () => {
    const a = albedo(tz()), b = albedo(tz());
    expect(maxDiff(a, b)).toBe(0);
    expect(maxDiff(a, albedo(tz({ seed: 2 })))).toBeGreaterThan(0.1);
  }, T);

  test('coverage at the defaults sits near the specs\' 70%, and density drops whole chips', () => {
    // Terrazzo guide specs ask for at least 70% aggregate exposure (e.g. University of Houston 09 66 13 §3.4A); Cleo's
    // scans measured less (0.41–0.52), likely counting fines and binder-toned chips as binder.
    const full = coverage(albedo(mask(), squareGrid(600), { groutMm: 0, bevelMm: 0 }, [256, 256]));
    expect(full).toBeGreaterThan(0.65);
    expect(full).toBeLessThan(0.8);
    const half = coverage(albedo(mask({ density: 0.5 }), squareGrid(600), { groutMm: 0, bevelMm: 0 }, [256, 256]));
    expect(half).toBeLessThan(0.75 * full);
    expect(coverage(albedo(mask({ density: 0 })))).toBe(0);
  }, T);

  test('a binder edit leaves the chips (colours and places) as they were', () => {
    const a = albedo(mask({ sizeMm: 40 })), b = albedo(mask({ sizeMm: 40, binder: { colour: '#606060', cloud: 0, grain: 0, holes: 0 } }));
    // Texels wholly inside a chip keep their colour exactly: about the chip coverage of them.
    let same = 0;
    for (let q = 0; q < a.w * a.h; q++) if ([0, 1, 2].every(c => a.data[4 * q + c] === b.data[4 * q + c])) same++;
    expect(same / (a.w * a.h)).toBeGreaterThan(0.2);
    expect(maxDiff(a, b)).toBeGreaterThan(0.05);
  }, T);

  const planks: Geometry = { ...GREY_CUBE.geometry, erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] };
  const marbled = tz({ variation: 0, relief: 0.6, chips: [{ colour: '#dedbd4', share: 1, source: 'marble', marble: 'calacatta' }, { colour: '#5d5b58', share: 1, source: 'colour' }] });
  const palladiana = { ...structuredClone(TERRAZZO_PRESETS.palladiana), type: 'terrazzo', seed: 3, variation: 0 } as Terrazzo;
  test.each([
    ['per tile', GREY_CUBE.geometry, tz({ variation: 0 }), 2],
    ['endless planks', planks, tz({ variation: 0 }), 2],
    ['endless planks, marble chips', planks, { ...marbled, scatter: 0 }, 2],
    ['poured, marble chips, relief', GREY_CUBE.geometry, { ...marbled, poured: true }, 2],
    ['palladiana', GREY_CUBE.geometry, palladiana, 2],
    // An extent that isn't the old fixed swatch's divisor: the swatch must follow the chip domain.
    ['palladiana over 5×5 tiles', GREY_CUBE.geometry, palladiana, 5],
  ] as const)('maps wrap without a seam: %s', (_n, g, t, e) => {
    const built = builtOf({ ...GREY_CUBE, geometry: g });
    withMaps(baker.bake({ built, surface: surf({ extent: [e, e] }), sizePx: [128, 128], material: t }), m => {
      for (const map of ['albedo', 'surface', 'height'] as MapName[]) {
        for (let k = 0; k <= 2; k++) {
          const l = m.read(map, k);
          for (let c = 0; c < (map === 'height' ? 1 : 3); c++) {
            // A seam: the mean jump across the wrap well over the mean jump between neighbours inside. (Not the largest
            // jump: chips are near texel size at the coarse levels, and the largest of a few dozen wrap texels against
            // thousands inside is a coin toss.) A tile window seam measures about 2.4× here.
            let inner = 0, n = 0, wrap = 0;
            for (let j = 0; j < l.h; j++) for (let i = 0; i < l.w; i++) {
              const v = texel(l, i, j, c);
              const right = Math.abs(texel(l, (i + 1) % l.w, j, c) - v), up = Math.abs(texel(l, i, (j + 1) % l.h, c) - v);
              if (i + 1 < l.w) { inner += right; n++; } else wrap += right;
              if (j + 1 < l.h) { inner += up; n++; } else wrap += up;
            }
            expect(wrap / (l.w + l.h), `${map} level ${k} channel ${c}`).toBeLessThanOrEqual(1.5 * inner / n + 1e-5);
          }
        }
      }
    });
  }, T);

  test('relief: 0 with no holes leaves the height as the plain bake; ±1 sinks binder or chips, never above the top', () => {
    const built = builtOf(GREY_CUBE);
    const height = (t: Terrazzo | null) => withMaps(baker.bake({ built, surface: surf(), sizePx: [128, 128], material: t }), m => m.read('height', 0));
    const flat = tz({ relief: 0, binder: { ...TERRAZZO_DEFAULT.binder, holes: 0 } });
    const none = height(null);
    expect(maxDiff(height(flat), none)).toBe(0);
    for (const relief of [-1, 1]) {
      const h = height({ ...flat, relief });
      let max = -Infinity, min = Infinity;
      for (let q = 0; q < h.w * h.h; q++) { max = Math.max(max, h.data[4 * q] - none.data[4 * q]); min = Math.min(min, h.data[4 * q] - none.data[4 * q]); }
      expect(max).toBeLessThanOrEqual(1e-6);
      expect(min).toBeLessThan(-0.2);
    }
  }, T);

  test('marble and tile chips read their swatches, the same twice', () => {
    const t = tz({ variation: 0, chips: [{ colour: '#44895c', share: 1, source: 'marble', marble: 'verde' }, { colour: '#ffffff', share: 1, source: 'tile' }] });
    const a = albedo(t), b = albedo(t);
    expect(maxDiff(a, b)).toBe(0);
    expect(maxDiff(a, albedo(tz({ variation: 0 })))).toBeGreaterThan(0.05);
    // A verde chip is green: some texel has clearly more green than red.
    let green = 0;
    for (let q = 0; q < a.w * a.h; q++) green = Math.max(green, a.data[4 * q + 1] - a.data[4 * q]);
    expect(green).toBeGreaterThan(0.03);
  }, T);

  test('a plain-painted piece is flat under terrazzo', () => {
    const built = builtOf(GREY_CUBE);
    const pieces = built.arrangement.classified.physicalPieces.length;
    const paint = Array.from({ length: pieces }, () => ({ colour: '#3366aa', material: 'plain' as const }));
    const l = withMaps(baker.bake({ built, surface: surf({ groutMm: 0, bevelMm: 0 }), sizePx: [64, 64], material: tz(), paint }), m => m.read('albedo', 0));
    const c = linearColour('#3366aa');
    for (let q = 0; q < l.w * l.h; q++) for (let k = 0; k < 3; k++) expect(l.data[4 * q + k]).toBeCloseTo(c[k], 3);
  }, T);

  test('every chip slot shows at any scatter, by its share', () => {
    for (const scatter of [0, 0.5, 1]) {
      const l = albedo(mask({ scatter, chips: [{ colour: '#ff0000', share: 1, source: 'colour' }, { colour: '#00ff00', share: 1, source: 'colour' }] }), squareGrid(600), { groutMm: 0, bevelMm: 0 }, [256, 256]);
      let red = 0, green = 0;
      for (let q = 0; q < l.w * l.h; q++) { if (l.data[4 * q] > 0.4) red++; if (l.data[4 * q + 1] > 0.4) green++; }
      expect(Math.min(red, green) / Math.max(red, green), `scatter ${scatter}`).toBeGreaterThan(0.4);
    }
  }, T);

  test('gap 0 at density 1 packs the chips tight', () => {
    const l = albedo(mask({ gapMm: 0, density: 1, shape: 0 }), squareGrid(600), { groutMm: 0, bevelMm: 0 }, [256, 256]);
    expect(coverage(l)).toBeGreaterThan(0.9);
  }, T);

  test('tile chips carry the floor\'s paint inside them: the floor itself stays terrazzo', () => {
    const built = builtOf(GREY_CUBE);
    const pieces = built.arrangement.classified.physicalPieces.length;
    const paint = Array.from({ length: pieces }, () => ({ colour: '#3366aa', material: 'plain' as const }));
    const t = mask({ chips: [{ colour: '#ffffff', share: 1, source: 'tile' }, { colour: '#ffffff', share: 1, source: 'colour' }] });
    const l = withMaps(baker.bake({ built, surface: surf({ groutMm: 0, bevelMm: 0 }), sizePx: [128, 128], material: t, paint }), m => m.read('albedo', 0));
    // The black binder shows between the chips, and the tile chips are the paint's blue.
    let dark = 0, blue = 0;
    for (let q = 0; q < l.w * l.h; q++) { if (l.data[4 * q + 2] < 0.05) dark++; if (l.data[4 * q + 2] > 2 * l.data[4 * q] + 0.05) blue++; }
    expect(dark / (l.w * l.h)).toBeGreaterThan(0.08);
    expect(blue).toBeGreaterThan(0);
  }, T);

  test('a marble swatch wraps with the chip domain: chips packed tight at scatter 0 show the stone without a seam', () => {
    // Every chip carrara, no binder between them, no scatter: the albedo is the swatch itself, so any jump at the wrap is
    // the swatch's. Over 5×5 tiles, which the old fixed 1200 mm swatch didn't divide.
    const t = tz({ variation: 0, dust: 0, gapMm: 0, density: 1, shape: 0, scatter: 0, poured: true, binder: { colour: '#000000', cloud: 0, grain: 0, holes: 0 },
      chips: [{ colour: '#ffffff', share: 1, source: 'marble', marble: 'carrara' }, { colour: '#ffffff', share: 1, source: 'marble', marble: 'carrara' }] });
    const l = albedo(t, squareGrid(300), { groutMm: 0, bevelMm: 0, extent: [5, 5] }, [256, 256]);
    for (let c = 0; c < 3; c++) {
      let inner = 0, n = 0, wrap = 0;
      for (let j = 0; j < l.h; j++) for (let i = 0; i < l.w; i++) {
        const v = texel(l, i, j, c);
        const right = Math.abs(texel(l, (i + 1) % l.w, j, c) - v), up = Math.abs(texel(l, i, (j + 1) % l.h, c) - v);
        if (i + 1 < l.w) { inner += right; n++; } else wrap += right;
        if (j + 1 < l.h) { inner += up; n++; } else wrap += up;
      }
      expect(wrap / (l.w + l.h), `channel ${c}`).toBeLessThanOrEqual(1.5 * inner / n + 1e-5);
    }
  }, T);
});
