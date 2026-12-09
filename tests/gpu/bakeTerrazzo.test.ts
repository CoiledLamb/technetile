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

  test('coverage at the defaults sits in the scans\' range, and density drops whole chips', () => {
    // Cleo's 5 scans measured 0.33–0.52 chip coverage (project file terrazzo/2026-12-09-scan-measurements.md).
    const full = coverage(albedo(mask(), squareGrid(600), { groutMm: 0, bevelMm: 0 }, [256, 256]));
    expect(full).toBeGreaterThan(0.33);
    expect(full).toBeLessThan(0.55);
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
  test.each([
    ['per tile', GREY_CUBE.geometry, tz({ variation: 0 })],
    ['endless planks', planks, tz({ variation: 0 })],
    ['poured, marble chips, relief', GREY_CUBE.geometry, { ...marbled, poured: true }],
    ['breccia', GREY_CUBE.geometry, { ...structuredClone(TERRAZZO_PRESETS.breccia), type: 'terrazzo', seed: 3, variation: 0 } as Terrazzo],
  ] as const)('maps wrap without a seam: %s', (_n, g, t) => {
    const built = builtOf({ ...GREY_CUBE, geometry: g });
    withMaps(baker.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [128, 128], material: t }), m => {
      for (const map of ['albedo', 'surface', 'height'] as MapName[]) {
        for (let k = 0; k <= 2; k++) {
          const l = m.read(map, k);
          for (let c = 0; c < (map === 'height' ? 1 : 3); c++) {
            // A seam is a jump at the wrap well beyond the largest jump between neighbours inside.
            const jumps: number[] = [];
            let wrap = 0;
            for (let j = 0; j < l.h; j++) for (let i = 0; i < l.w; i++) {
              const v = texel(l, i, j, c);
              const right = texel(l, (i + 1) % l.w, j, c), up = texel(l, i, (j + 1) % l.h, c);
              if (i + 1 < l.w) jumps.push(Math.abs(right - v)); else wrap = Math.max(wrap, Math.abs(right - v));
              if (j + 1 < l.h) jumps.push(Math.abs(up - v)); else wrap = Math.max(wrap, Math.abs(up - v));
            }
            expect(wrap, `${map} level ${k} channel ${c}`).toBeLessThanOrEqual(Math.max(...jumps) + 1e-5);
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
    const t = tz({ variation: 0, chips: [{ colour: '#dedbd4', share: 1, source: 'marble', marble: 'verde' }, { colour: '#ffffff', share: 1, source: 'tile' }] });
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
});
