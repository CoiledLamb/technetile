import { afterAll, describe, expect, test } from 'vitest';
import { createBaker } from '../../src/bake/baker';
import { AO_RADIUS_MM, DEFAULT_SURFACE, type Surface } from '../../src/editor/surface';
import { at, boxDown, builtOf, channel, GREY_CUBE, meanAbsDiff, preset, renderer, texel, withMaps } from './fixtures';

const baker = createBaker(renderer());
afterAll(() => { baker.dispose(); renderer().dispose(); renderer().forceContextLoss(); });

const surf = (patch: Partial<Surface> = {}): Surface => ({ ...DEFAULT_SURFACE, extent: [1, 1], ...patch });
const T = 60_000;

describe('baker: normal and AO', () => {
  test.each([['grey cube', GREY_CUBE], ['ogee', preset('ogee')]])('normals are unit length: %s', (_n, recipe) => {
    withMaps(baker.bake({ built: builtOf(recipe), surface: surf(), sizePx: [512, 512] }), m => {
      let tilted = 1;
      for (let k = 0; k < m.levels; k++) {
        const l = m.read('normal', k);
        let worst = 0;
        for (let j = 0; j < l.h; j++) for (let i = 0; i < l.w; i++) {
          const n = [0, 1, 2].map(c => 2 * texel(l, i, j, c) - 1);
          worst = Math.max(worst, Math.abs(Math.hypot(n[0], n[1], n[2]) - 1));
          tilted = Math.min(tilted, n[2]);
        }
        expect(worst, `level ${k}`).toBeLessThanOrEqual(0.01);
      }
      expect(tilted, 'some normal leans').toBeLessThan(0.9);
    });
  }, T);

  test.each([['grey cube', GREY_CUBE], ['curved triangles', preset('curved-triangles')]])('normals are the height slope, wrapping: %s', (_n, recipe) => {
    // Central differences of the read-back height in mm, neighbours across the texture edge wrapped.
    // The grey cube's joint lies on that edge; curved triangles' edges cross relief unlike their
    // mirror image. Texels are stretched, so a step in texels instead of mm shows.
    withMaps(baker.bake({ built: builtOf(recipe), surface: surf(), sizePx: [256, 160] }), m => {
      for (let k = 0; k <= 3; k++) {
        const h = m.read('height', k), nrm = m.read('normal', k);
        const tx = m.extentMm[0] / h.w, ty = m.extentMm[1] / h.h;
        let worst = 0;
        for (let j = 0; j < h.h; j++) for (let i = 0; i < h.w; i++) {
          const gx = (texel(h, (i + 1) % h.w, j) - texel(h, (i + h.w - 1) % h.w, j)) / (2 * tx);
          const gy = (texel(h, i, (j + 1) % h.h) - texel(h, i, (j + h.h - 1) % h.h)) / (2 * ty);
          const len = Math.hypot(gx, gy, 1);
          const want = [-gx / len, -gy / len, 1 / len];
          for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(2 * texel(nrm, i, j, c) - 1 - want[c]));
        }
        expect(worst, `level ${k}`).toBeLessThanOrEqual(2e-3); // half-float
      }
    });
  }, T);

  test('normals face away from the joint', () => {
    // 300 mm cells at 1024 px; a 3 mm grout and a 2 mm chamfer put the bevel 1.5–3.5 mm from each
    // joint's centre line, at x = 300 (= 0) and y = 300 (= 0).
    withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf({ bevelMm: 2 }), sizePx: [1024, 1024] }), m => {
      const nrm = m.read('normal', 0);
      const n = (x: number, y: number, c: number): number => 2 * at(nrm, m.extentMm, x, y, c) - 1;
      expect(n(297.5, 150, 0)).toBeGreaterThan(0.3);
      expect(n(2.5, 150, 0)).toBeLessThan(-0.3);
      expect(n(150, 297.5, 1)).toBeGreaterThan(0.3);
      expect(n(150, 2.5, 1)).toBeLessThan(-0.3);
    });
  }, T);

  test('AO and relief keep their size across resolutions', () => {
    withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf(), sizePx: [512, 512] }), coarse => {
      withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf(), sizePx: [1024, 1024] }), fine => {
        const ao = coarse.read('ao', 0);
        expect(channel(ao, 0).reduce((a, b) => Math.min(a, b)), 'some texel occluded').toBeLessThan(0.9);
        expect(meanAbsDiff(ao, boxDown(fine.read('ao', 0), 2), 0), 'ao').toBeLessThanOrEqual(0.01);
        expect(meanAbsDiff(fine.read('ao', 1), ao, 0), 'ao level 1 of the 1024 bake').toBeLessThanOrEqual(0.01);
        expect(meanAbsDiff(coarse.read('height', 0), boxDown(fine.read('height', 0), 2), 0), 'height').toBeLessThanOrEqual(0.01);
      });
    });
  }, T);

  test('AO reaches 8 mm at any texel size', () => {
    // A 20 mm grout, 10 mm deep with square edges: its walls stand 10 mm from the centre line.
    expect(AO_RADIUS_MM).toBe(8);
    for (const px of [512, 1024]) {
      withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf({ groutMm: 20, groutDepthMm: 10, bevel: 'square', bevelMm: 0 }), sizePx: [px, px] }), m => {
        const ao = m.read('ao', 0);
        expect(at(ao, m.extentMm, 0, 150), `${px} px, 10 mm from the walls`).toBeGreaterThan(0.999);
        expect(at(ao, m.extentMm, 3, 150), `${px} px, 7 mm from a wall`).toBeLessThan(0.95);
      });
    }
  }, T);

  test('AO wraps: the joint on the edge matches the one inside', () => {
    // Two periods each way: shifted by one period, every texel lands on its own copy.
    withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf({ extent: [2, 2] }), sizePx: [512, 512] }), m => {
      const ao = m.read('ao', 0);
      let worst = 0;
      for (let j = 0; j < ao.h; j++) for (let i = 0; i < ao.w; i++) {
        worst = Math.max(worst, Math.abs(texel(ao, i, j) - texel(ao, (i + 256) % 512, (j + 256) % 512)));
      }
      expect(worst).toBeLessThanOrEqual(1e-3);
    });
  }, T);

  test('joints are occluded, tops are open', () => {
    withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf(), sizePx: [1024, 1024] }), m => {
      const ao = m.read('ao', 0);
      expect(at(ao, m.extentMm, 0, 150)).toBeLessThan(0.9);
      expect(at(ao, m.extentMm, 150, 150)).toBeGreaterThan(0.99);
    });
  }, T);
});
