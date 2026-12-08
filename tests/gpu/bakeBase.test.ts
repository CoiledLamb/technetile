import { NearestFilter, NearestMipmapNearestFilter } from 'three';
import { afterAll, describe, expect, test } from 'vitest';
import { createBaker, type MapName } from '../../src/bake/baker';
import { srgbToLinear } from '../../src/editor/srgb';
import { BEVELS, DEFAULT_SURFACE, previewSize, type Bevel, type Surface } from '../../src/editor/surface';
import { at, boxDown, builtOf, channel, cusps, GREY_CUBE, MAP_NAMES, meanAbsDiff, preset, renderer, rolesGrid, squareGrid, texel, withMaps } from './fixtures';

const baker = createBaker(renderer());
afterAll(() => { baker.dispose(); renderer().dispose(); renderer().forceContextLoss(); });

const surf = (patch: Partial<Surface> = {}): Surface => ({ ...DEFAULT_SURFACE, extent: [1, 1], ...patch });
const T = 60_000;

describe('baker: base maps', () => {
  test('grey cube height spans the grout depth', () => {
    withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf(), sizePx: [1024, 1024] }), m => {
      // Nearest, so the float32 height stays complete without OES_texture_float_linear.
      expect([m.textures.height.minFilter, m.textures.height.magFilter]).toEqual([NearestMipmapNearestFilter, NearestFilter]);
      const h = channel(m.read('height', 0), 0);
      const min = h.reduce((a, b) => Math.min(a, b)), max = h.reduce((a, b) => Math.max(a, b));
      expect(min).toBeGreaterThanOrEqual(-2 - 1e-4);
      expect(min).toBeLessThanOrEqual(-1.99);
      expect(Math.abs(max)).toBeLessThanOrEqual(1e-6);
    });
  }, T);

  test.each([['grey cube', GREY_CUBE], ['ogee', preset('ogee')], ['trihex', preset('trihex')]])('maps wrap without a seam: %s', (_n, recipe) => {
    const built = builtOf(recipe);
    const rect = built.arrangement.rect!;
    const long = Math.max(rect.wMm, rect.hMm);
    const size: [number, number] = [Math.round((256 * rect.wMm) / long / 4) * 4, Math.round((256 * rect.hMm) / long / 4) * 4];
    withMaps(baker.bake({ built, surface: surf(), sizePx: size }), m => {
      // Not normals: they flip sign across a joint's centre line, which on the grey cube is the wrap edge;
      // bakeDerived's slope test covers their wrap.
      for (const map of ['height', 'albedo', 'surface', 'ao'] as MapName[]) {
        for (let k = 0; k <= 3; k++) {
          const l = m.read(map, k);
          for (let c = 0; c < 4; c++) {
            let interior = 0, wrap = 0;
            for (let j = 0; j < l.h; j++) for (let i = 0; i < l.w; i++) {
              const v = texel(l, i, j, c);
              const right = texel(l, (i + 1) % l.w, j, c), up = texel(l, i, (j + 1) % l.h, c);
              if (i + 1 < l.w) interior = Math.max(interior, Math.abs(right - v)); else wrap = Math.max(wrap, Math.abs(right - v));
              if (j + 1 < l.h) interior = Math.max(interior, Math.abs(up - v)); else wrap = Math.max(wrap, Math.abs(up - v));
            }
            expect(wrap, `${map} level ${k} channel ${c}`).toBeLessThanOrEqual(interior + 1e-5);
          }
        }
      }
    });
  }, T);

  test('placeholder colours are exact', () => {
    const piece = srgbToLinear(128 / 255), grout = srgbToLinear(96 / 255), inlay = srgbToLinear(176 / 255);
    // Albedo and surface are half-float: 5e-4 is the rounding there, under a tenth of an 8-bit sRGB step.
    const near = (got: number, want: number, what: string): void => expect(Math.abs(got - want), what).toBeLessThanOrEqual(5e-4);
    // Surface is G roughness, B metal.
    withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf({ bevelMm: 0 }), sizePx: [256, 256] }), m => {
      near(at(m.read('albedo', 0), m.extentMm, 150, 150, 0), piece, 'piece albedo');
      const sf = m.read('surface', 0);
      near(at(sf, m.extentMm, 150, 150, 1), 0.6, 'piece roughness');
      near(at(sf, m.extentMm, 150, 150, 2), 0, 'piece metal');
    });
    withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf({ groutMm: 20 }), sizePx: [256, 256] }), m => {
      const alb = m.read('albedo', 0), sf = m.read('surface', 0);
      for (let c = 0; c < 3; c++) near(at(alb, m.extentMm, 0, 150, c), grout, `grout albedo ${c}`);
      near(at(sf, m.extentMm, 0, 150, 1), 0.9, 'grout roughness');
      near(at(sf, m.extentMm, 0, 150, 2), 0, 'grout metal');
    });
    // 60 mm cells, groove at x = 30, inlay at y = 30; odd sizes put a texel centre on each line.
    withMaps(baker.bake({ built: builtOf(rolesGrid(60)), surface: surf(), sizePx: [513, 513] }), m => {
      const alb = m.read('albedo', 0), hgt = m.read('height', 0), sf = m.read('surface', 0);
      const mid = 256; // (256 + 0.5) · 60 / 513 = 30 mm
      const quarter = 128; // ≈ 15 mm
      for (let c = 0; c < 3; c++) near(texel(alb, quarter, mid, c), inlay, `inlay albedo ${c}`);
      near(texel(sf, quarter, mid, 1), 0.4, 'inlay roughness');
      near(texel(sf, quarter, mid, 2), 0, 'inlay metal');
      expect(texel(hgt, quarter, mid)).toBe(0);
      expect(Math.abs(texel(hgt, mid, quarter) - -1.5)).toBeLessThanOrEqual(0.05);
    });
  }, T);

  test.each([['ogee'], ['hexagram-stars']])('each level is the area average of its footprint: %s', name => {
    const built = builtOf(preset(name));
    const p = previewSize(built.arrangement.rect!, [1, 1]);
    const base: [number, number] = [p[0] / 4, p[1] / 4]; // 256 on the long side
    withMaps(baker.bake({ built, surface: surf(), sizePx: base }), m => {
      for (let k = 1; k < m.levels; k++) {
        const h = m.read('height', k), a = m.read('albedo', k);
        // Baked at four times this level's size, box-averaged back down.
        withMaps(baker.bake({ built, surface: surf(), sizePx: [h.w * 4, h.h * 4] }), r => {
          expect(meanAbsDiff(h, boxDown(r.read('height', 0), 4), 0), `height level ${k}`).toBeLessThanOrEqual(0.02);
          expect(meanAbsDiff(a, boxDown(r.read('albedo', 0), 4), 0), `albedo level ${k}`).toBeLessThanOrEqual(0.002);
        });
      }
    });
    // Coarse levels sample finer than S per side, so also hold every level to level 0 of a 1024 bake.
    const fine: [number, number] = name === 'ogee' ? [1024, 1024] : [512, 1024];
    withMaps(baker.bake({ built, surface: surf(), sizePx: fine }), m => {
      const h0 = m.read('height', 0), a0 = m.read('albedo', 0);
      for (let k = 1; k < m.levels; k++) {
        const n = 2 ** k;
        if (h0.w % n !== 0 || h0.h % n !== 0) continue;
        expect(meanAbsDiff(m.read('height', k), boxDown(h0, n), 0), `height level ${k} vs level 0`).toBeLessThanOrEqual(0.02);
        expect(meanAbsDiff(m.read('albedo', k), boxDown(a0, n), 0), `albedo level ${k} vs level 0`).toBeLessThanOrEqual(0.002);
      }
    });
  }, T);

  test('a sharp tip fades as it shrinks', () => {
    // Ogee's arcs meet tangentially at its cusps. Walk out from a cusp along the tip until level 0
    // shows the piece colour: the tip's end. Five points from there, 1 mm apart, are the region.
    // While a texel is no wider than the grout, each point moves toward the grout colour at every
    // level, never back. (Past that a texel holds whole joints and neighbouring pieces, and every
    // value heads for the texture's mean, which a 1 × 1 level is.)
    const piece = srgbToLinear(128 / 255), grout = srgbToLinear(96 / 255);
    const built = builtOf(preset('ogee'));
    const [cusp] = cusps(built);
    expect(cusp).toBeDefined();
    const s0 = surf();
    withMaps(baker.bake({ built, surface: s0, sizePx: [1024, 1024] }), m => {
      const wrap = (v: number, e: number): number => ((v % e) + e) % e;
      const along = (s: number): [number, number] => [wrap(cusp.p[0] + s * cusp.dir[0], m.extentMm[0]), wrap(cusp.p[1] + s * cusp.dir[1], m.extentMm[1])];
      const l0 = m.read('albedo', 0);
      let tip = 0;
      while (tip < 100 && Math.abs(at(l0, m.extentMm, ...along(tip)) - piece) > 1e-4) tip += 0.25;
      expect(tip).toBeGreaterThan(5);
      expect(tip).toBeLessThan(100);
      const levels = Array.from({ length: m.levels }, (_, k) => k).filter(k => m.extentMm[0] / m.read('albedo', k).w <= s0.groutMm);
      expect(levels.length).toBeGreaterThanOrEqual(4);
      const maps = levels.map(k => m.read('albedo', k));
      let last = 0;
      for (let q = 0; q < 5; q++) {
        const pt = along(tip + q);
        const dist = maps.map(l => Math.abs(at(l, m.extentMm, ...pt) - grout));
        for (let k = 1; k < dist.length; k++) expect(dist[k], `point ${q}, level ${levels[k]}`).toBeLessThanOrEqual(dist[k - 1] + 1e-6);
        last += dist[dist.length - 1] / 5;
      }
      expect(last).toBeLessThan(0.5 * (piece - grout)); // a fade, not a hold
    });
  }, T);

  test('zero surface is flat and finite', () => {
    for (const bevel of BEVELS) {
      withMaps(baker.bake({ built: builtOf(GREY_CUBE), surface: surf({ groutMm: 0, groutDepthMm: 0, bevelMm: 0, bevel }), sizePx: [64, 64] }), m => {
        for (let k = 0; k < m.levels; k++) {
          for (const map of MAP_NAMES) {
            const l = m.read(map, k);
            expect(l.data.every(Number.isFinite), `${bevel} ${map} level ${k}`).toBe(true);
          }
          expect(channel(m.read('height', k), 0).every(v => v === 0), `${bevel} height level ${k}`).toBe(true);
        }
      });
    }
  }, T);

  test('square bevel steps at the grout edge', () => {
    // 60 mm cells at 225 px: texels of 0.267 mm, texel 7 centred at x = 2 mm, 0.5 mm past the 1.5 mm grout edge.
    withMaps(baker.bake({ built: builtOf(squareGrid(60)), surface: surf({ bevel: 'square' }), sizePx: [225, 225] }), m => {
      const hgt = m.read('height', 0);
      expect(((7 + 0.5) * 60) / 225).toBeCloseTo(2, 9);
      expect(texel(hgt, 7, 112)).toBe(0);
      expect(texel(hgt, 225 - 1 - 7, 112)).toBe(0);
      expect(texel(hgt, 3, 112)).toBeLessThan(-1.9); // still in the grout
    });
  }, T);

  test('bevel profiles follow their curves', () => {
    // A vertical joint at x = 0: texel i averages the cross-section over x in [i·T, (i+1)·T].
    // r = 2 runs the grout depths either side of each profile's cut (0, 2D = r, D = r); r = 20, the
    // largest bevel, puts a long profile under footprints of 0.27 mm, where a difference of two
    // antiderivatives would lose float32 precision in proportion to r²/footprint.
    const g = 1.5, tx = 60 / 225;
    const p = (bevel: Bevel, r: number, t: number): number => {
      if (bevel === 'chamfer') return -(r - t);
      if (bevel === 'round') return -(r - Math.sqrt(r * r - (r - t) * (r - t)));
      if (bevel === 'pillow') return -(r / 2) * (1 - Math.sin((Math.PI / 2) * (t / r)));
      if (bevel === 'cove') return -Math.sqrt(r * r - t * t);
      if (bevel === 'ogee') return -(r / 2) * (1 + Math.cos(Math.PI * (t / r)));
      if (bevel === 'step') return -r / 2;
      return 0;
    };
    const cases: [number, number[]][] = [[2, [0, 0.5, 1, 1.5, 2, 3]], [20, [0, 10]]];
    for (const [r, depths] of cases) {
      const texels = Math.ceil((g + r) / tx) + 1;
      for (const D of depths) {
        for (const bevel of BEVELS) {
          const h = (x: number): number => (x < g ? -D : x < g + r ? Math.max(-D, p(bevel, r, x - g)) : 0);
          withMaps(baker.bake({ built: builtOf(squareGrid(60)), surface: surf({ groutMm: 2 * g, groutDepthMm: D, bevel, bevelMm: r }), sizePx: [225, 225] }), m => {
            const hgt = m.read('height', 0);
            for (let i = 0; i < texels; i++) {
              let want = 0;
              const n = 20000;
              for (let q = 0; q < n; q++) want += h((i + (q + 0.5) / n) * tx) / n;
              // 1e-4·r mm (2e-4 at r = 2): the pillow and ogee lean on the GPU's trig, which SwiftShader
              // computes to about 1e-4 absolute, times a profile at most r deep. Independent of the footprint.
              expect(Math.abs(texel(hgt, i, 112) - want), `${bevel} r ${r} depth ${D} texel ${i}`).toBeLessThanOrEqual(1e-4 * Math.max(2, r));
            }
          });
        }
      }
    }
  }, T);

  test('no rectangular period bakes nothing', () => {
    const real = builtOf(GREY_CUBE);
    expect(baker.bake({ built: { ...real, arrangement: { ...real.arrangement, rect: null } }, surface: surf() })).toBeNull();
    expect(baker.bake({ built: { ...real, arrangement: { ...real.arrangement, notices: ['texture period covers 100 cells (> 64)'] } }, surface: surf() })).toBeNull();
  });
});
