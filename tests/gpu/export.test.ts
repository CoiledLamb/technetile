// Export on the real shaders: bake, zip, unzip, decode the PNG bytes, and check them the way an engine
// would read them (parent spec §7.2).

import { unzipSync } from 'fflate';
import { afterAll, describe, expect, test } from 'vitest';
import { createBaker } from '../../src/bake/baker';
import { DEFAULT_SURFACE, extentOf, type Surface } from '../../src/editor/surface';
import { exportZip } from '../../src/export/bundle';
import { GENERIC } from '../../src/export/presets';
import { exportSize, squareFit } from '../../src/export/size';
import { strFromU8 } from 'fflate';
import type { Recipe } from '../../src/editor/recipe';
import { decodePng, type Decoded } from '../export/decodePng';
import { builtOf, GREY_CUBE, preset, renderer } from './fixtures';

const baker = createBaker(renderer());
afterAll(() => { baker.dispose(); renderer().dispose(); renderer().forceContextLoss(); });
const T = 60_000;

function exported(recipe: Recipe, long: number, surface: Surface = { ...DEFAULT_SURFACE, extent: [1, 1] }): Record<string, Decoded> {
  const built = builtOf(recipe);
  const rect = built.arrangement.rect!;
  const ext = extentOf(surface, rect);
  const extentMm: [number, number] = [rect.wMm * ext[0], rect.hMm * ext[1]];
  const maps = baker.bake({ built, surface, sizePx: exportSize(extentMm, long) })!;
  try {
    const out = exportZip({ maps, recipe: { ...recipe, surface }, name: 'fixture', preset: GENERIC, shareUrl: null, toolVersion: 'test' });
    const files = unzipSync(out.zip);
    const res = Math.max(...maps.size);
    const pick = (m: string): Decoded => decodePng(files[`fixture_${m}_${res}.png`]);
    return Object.fromEntries(['albedo', 'normal-gl', 'height', 'roughness', 'metalness', 'ao'].map(m => [m, pick(m)]));
  } finally { maps.dispose(); }
}

const px = (d: Decoded, x: number, y: number, c = 0): number => d.data[(y * d.w + x) * d.channels + c];

describe('export: generic zip on the real baker', () => {
  test.each([['grey cube', GREY_CUBE], ['ogee', preset('ogee')], ['trihex', preset('trihex')]])('no seam in any file: %s', (_n, recipe) => {
    const files = exported(recipe, 256);
    for (const [name, d] of Object.entries(files)) {
      if (name === 'normal-gl') continue; // flips sign across a joint on the wrap edge; the slope test covers it
      for (let c = 0; c < d.channels; c++) {
        let interior = 0, wrap = 0;
        for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
          const v = px(d, x, y, c);
          if (x + 1 < d.w) interior = Math.max(interior, Math.abs(v - px(d, x + 1, y, c)));
          if (y + 1 < d.h) interior = Math.max(interior, Math.abs(v - px(d, x, y + 1, c)));
        }
        for (let y = 0; y < d.h; y++) wrap = Math.max(wrap, Math.abs(px(d, d.w - 1, y, c) - px(d, 0, y, c)));
        for (let x = 0; x < d.w; x++) wrap = Math.max(wrap, Math.abs(px(d, x, d.h - 1, c) - px(d, x, 0, c)));
        expect(wrap, `${name} channel ${c}`).toBeLessThanOrEqual(interior + 1); // ≤ one 8/16-bit step of rounding
      }
    }
  }, T);

  test('height is truly 16-bit with many levels', () => {
    const h = exported(preset('ogee'), 512).height;
    expect(h.bits).toBe(16);
    expect(new Set(h.data).size).toBeGreaterThan(256);
    let lo = 65535, hi = 0;
    for (const v of h.data) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect([lo, hi]).toEqual([0, 65535]);
  }, T);

  test('normals are unit length within the 8-bit step', () => {
    const n = exported(preset('ogee'), 256)['normal-gl'];
    let worst = 0;
    for (let i = 0; i < n.w * n.h; i++) {
      const v = [0, 1, 2].map(c => n.data[i * 3 + c] / 127.5 - 1);
      worst = Math.max(worst, Math.abs(Math.hypot(...v) - 1));
    }
    expect(worst).toBeLessThan(0.01);
  }, T);

  test('slopes: +x and +y (image up) follow the OpenGL convention', () => {
    // Grey cube, 300 mm cell, joints on the texture's edges. Just inside the left edge the bevel rises
    // toward +x, so the normal leans −x (red < 128); just inside the bottom edge (the image's last rows)
    // it rises toward +y, so it leans −y (green < 128 in OpenGL, which means "up the image" is +y).
    const d = exported(GREY_CUBE, 512, { ...DEFAULT_SURFACE, extent: [1, 1], bevelMm: 8 });
    const n = d['normal-gl'];
    const mid = n.h >> 1, col = n.w >> 1;
    const leftRed = Math.min(...Array.from({ length: 24 }, (_, x) => px(n, x, mid, 0)));
    const rightRed = Math.max(...Array.from({ length: 24 }, (_, x) => px(n, n.w - 1 - x, mid, 0)));
    const bottomGreen = Math.min(...Array.from({ length: 24 }, (_, y) => px(n, col, n.h - 1 - y, 1)));
    const topGreen = Math.max(...Array.from({ length: 24 }, (_, y) => px(n, col, y, 1)));
    expect(leftRed).toBeLessThan(100);
    expect(rightRed).toBeGreaterThan(156);
    expect(bottomGreen).toBeLessThan(100);
    expect(topGreen).toBeGreaterThan(156);
    // and the height agrees: the piece top is in the middle, the joint at the edges
    expect(px(d.height, col, mid)).toBe(65535);
    expect(px(d.height, 0, mid)).toBeLessThan(1000);
  }, T);

  test('non-square texture keeps its aspect', () => {
    const files = exported(preset('trihex'), 256);
    const a = files.albedo;
    expect(Math.max(a.w, a.h)).toBe(256);
    expect(Math.min(a.w, a.h) % 4).toBe(0);
  }, T);

  test('fit to square: whole repeats, res × res, stretch stated, still seamless', () => {
    const recipe: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, cellMm: [300, 149] } } };
    const built = builtOf(recipe);
    const rect = built.arrangement.rect!;
    const fit = squareFit(rect, [1, 1])!;
    expect(fit.extent).toEqual([1, 2]);
    const surface = { ...DEFAULT_SURFACE, extent: fit.extent };
    const maps = baker.bake({ built, surface, sizePx: [256, 256] })!;
    try {
      const out = exportZip({ maps, recipe, name: 'sq', preset: GENERIC, shareUrl: null, toolVersion: 't', stretch: fit.stretch });
      const files = unzipSync(out.zip);
      expect(strFromU8(files['README.txt'])).toContain('Fitted to a square: the pixels stretch the real aspect by 0.67%');
      const h = decodePng(files['sq_height_256.png']);
      expect([h.w, h.h]).toEqual([256, 256]);
      let interior = 0, wrap = 0;
      for (let y = 0; y < h.h; y++) for (let x = 0; x + 1 < h.w; x++) interior = Math.max(interior, Math.abs(px(h, x, y) - px(h, x + 1, y)));
      for (let x = 0; x < h.w; x++) wrap = Math.max(wrap, Math.abs(px(h, x, h.h - 1) - px(h, x, 0)));
      expect(wrap).toBeLessThanOrEqual(interior + 1);
    } finally { maps.dispose(); }
  }, T);
});
