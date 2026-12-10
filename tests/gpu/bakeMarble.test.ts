import { afterAll, describe, expect, test } from 'vitest';
import { WebGLRenderer } from 'three';
import { createBaker, type MapName } from '../../src/bake/baker';
import { edgeDist, instanceAt, packPieces } from '../../src/bake/pieces';
import { slabSize } from '../../src/bake/veins';
import { linearColour, MARBLE_DEFAULT, MARBLE_PRESETS, type Marble } from '../../src/editor/material';
import { DEFAULT_SURFACE, type Surface } from '../../src/editor/surface';
import type { Geometry } from '../../src/kernel';
import { mulberry32 } from '../../src/kernel/fuzz';
import { boxDown, builtOf, GREY_CUBE, MAP_NAMES, preset, renderer, squareGrid, texel, withMaps, type Level } from './fixtures';

const baker = createBaker(renderer());
afterAll(() => { baker.dispose(); renderer().dispose(); renderer().forceContextLoss(); });

const T = 120_000;
const surf = (patch: Partial<Surface> = {}): Surface => ({ ...DEFAULT_SURFACE, extent: [1, 1], ...patch });
const marble = (patch: Partial<Marble> = {}): Marble => ({ ...MARBLE_DEFAULT, ...patch });
const plain = marble({ veins: 0, branching: 0, cloud: 0, grain: 0 });
const sizeFor = (rect: { wMm: number; hMm: number }, extent: [number, number], long = 256): [number, number] => {
  const w = rect.wMm * extent[0], h = rect.hMm * extent[1], l = Math.max(w, h);
  return [Math.max(4, Math.round((long * w) / l / 4) * 4), Math.max(4, Math.round((long * h) / l / 4) * 4)];
};
/** Distance from (x, y) to the nearest edge copy over the extent (brute force over the pack). */
const edgeGap = (pk: ReturnType<typeof packPieces>, x: number, y: number): number => {
  let d = Infinity;
  for (let e = 0; e < pk.count; e++) d = Math.min(d, edgeDist(pk.edges, 8 * e, x, y).d);
  return d;
};
const maxDiff = (a: Level, b: Level): number => { let m = 0; for (let i = 0; i < a.data.length; i++) m = Math.max(m, Math.abs(a.data[i] - b.data[i])); return m; };

describe('baker: marble', () => {
  test.each(['ogee', 'trihex'])('without a material the maps are unchanged, also after a marble bake: %s', name => {
    const built = builtOf(preset(name));
    const size = sizeFor(built.arrangement.rect!, [1, 1]);
    const read = (m: Marble | null | undefined): Record<string, Level> => withMaps(baker.bake({ built, surface: surf(), sizePx: size, material: m }), mp => {
      const out: Record<string, Level> = {};
      for (const map of MAP_NAMES) for (let k = 0; k <= 3; k++) out[`${map}${k}`] = mp.read(map, k);
      return out;
    });
    const before = read(undefined);
    withMaps(baker.bake({ built, surface: surf(), sizePx: size, material: MARBLE_DEFAULT }), () => {});
    const after = read(undefined), asNull = read(null);
    for (const key of Object.keys(before)) {
      expect(maxDiff(before[key], after[key]), key).toBe(0);
      expect(maxDiff(before[key], asNull[key]), key).toBe(0);
    }
  }, T);

  test.each(['herringbone', 'octagon-dot', 'hex-truchet'])('debug ids match instanceAt: %s', name => {
    const built = builtOf(preset(name));
    const s = surf({ extent: [2, 2] });
    const size = sizeFor(built.arrangement.rect!, [2, 2]);
    withMaps(baker.bake({ built, surface: s, sizePx: size, material: MARBLE_DEFAULT, debugInstances: true }), m => {
      const pk = packPieces(built.arrangement, m.extentMm, MARBLE_DEFAULT, slabSize(m.extentMm));
      const l = m.read('albedo', 0);
      const rng = mulberry32(3);
      let n = 0;
      for (let tries = 0; n < 200 && tries < 20000; tries++) {
        const i = Math.floor(rng() * l.w), j = Math.floor(rng() * l.h);
        const x = (i + 0.5) * m.extentMm[0] / l.w, y = (j + 0.5) * m.extentMm[1] / l.h;
        if (edgeGap(pk, x, y) < s.groutMm / 2 + 1) continue;
        n++;
        expect(texel(l, i, j, 0), `${x},${y}`).toBe(instanceAt(pk, [x, y])!.inst);
      }
      expect(n).toBe(200);
    });
  }, T);

  test('plain marble without variation: each piece uniform and alike', () => {
    const grey = marble({ ...plain, colours: { base: '#cccccc', vein: '#cccccc', fine: '#cccccc' }, variation: 0 });
    const built = builtOf(GREY_CUBE);
    withMaps(baker.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [128, 128], material: grey }), m => {
      const pk = packPieces(built.arrangement, m.extentMm, grey, slabSize(m.extentMm));
      const l = m.read('albedo', 0), sf = m.read('surface', 0);
      const base = linearColour(grey.colours.base);
      const seen = new Map<number, number>();
      for (let j = 0; j < l.h; j++) for (let i = 0; i < l.w; i++) {
        const x = (i + 0.5) * m.extentMm[0] / l.w, y = (j + 0.5) * m.extentMm[1] / l.h;
        if (edgeGap(pk, x, y) < 12) continue;
        const inst = instanceAt(pk, [x, y])!.inst;
        for (let c = 0; c < 3; c++) expect(Math.abs(texel(l, i, j, c) - base[c])).toBeLessThanOrEqual(1e-3);
        expect(Math.abs(texel(sf, i, j, 1) - 0.08)).toBeLessThanOrEqual(1e-3);
        seen.set(inst, texel(l, i, j, 0));
      }
      expect(seen.size).toBe(4);
      expect(new Set([...seen.values()].map(v => v.toFixed(4))).size).toBe(1);
    });
  }, T);

  test('grout 0: a joint texel mixes only its two neighbours', () => {
    const built = builtOf(squareGrid(300));
    // 300 mm over 100 texels: the joint at x = 300 falls inside texel 33.
    withMaps(baker.bake({ built, surface: surf({ groutMm: 0, bevelMm: 0, extent: [2, 1] }), sizePx: [200, 100], material: plain }), m => {
      const l = m.read('albedo', 0);
      let checked = 0;
      for (let j = 5; j < l.h - 5; j++) {
        for (const i of [33, 66]) { // texels straddling x = 300 and x = 600 (wraps: 0)
          const left = texel(l, i - 2, j, 0), right = texel(l, i + 2, j, 0), mid = texel(l, i, j, 0);
          const lo = Math.min(left, right), hi = Math.max(left, right);
          expect(mid).toBeGreaterThanOrEqual(lo - 2e-3);
          expect(mid).toBeLessThanOrEqual(hi + 2e-3);
          // The same mix in every channel.
          const a = hi > lo ? (mid - right) / (left - right) : 0.5;
          for (let c = 1; c < 3; c++) {
            const want = a * texel(l, i - 2, j, c) + (1 - a) * texel(l, i + 2, j, c);
            expect(Math.abs(texel(l, i, j, c) - want)).toBeLessThanOrEqual(2e-3);
          }
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(100);
    });
  }, T);

  test('coarse texels: thin veins lower the mean instead of flipping it', () => {
    const built = builtOf(GREY_CUBE);
    const m0 = marble({ branching: 1, veins: 0.8, widthMm: 1.5 });
    withMaps(baker.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [256, 256], material: m0 }), m => {
      const l0 = m.read('albedo', 0), l4 = m.read('albedo', 4), box = boxDown(l0, 16);
      let mean4 = 0, meanBox = 0, worst = 0, lo = Infinity, hi = -Infinity;
      for (let q = 0; q < l0.w * l0.h; q++) { lo = Math.min(lo, l0.data[4 * q]); hi = Math.max(hi, l0.data[4 * q]); }
      for (let q = 0; q < l4.w * l4.h; q++) {
        mean4 += l4.data[4 * q]; meanBox += box.data[4 * q];
        worst = Math.max(worst, Math.abs(l4.data[4 * q] - box.data[4 * q]));
      }
      mean4 /= l4.w * l4.h; meanBox /= l4.w * l4.h;
      expect(Math.abs(mean4 - meanBox)).toBeLessThanOrEqual(0.02);
      // No coarse texel strays from the box-filtered fine level by more than a fraction of the fine contrast.
      expect(worst).toBeLessThanOrEqual(0.25 * (hi - lo));
    });
  }, T);

  test('wash and fracture mark the stone and stay within its colours', () => {
    // Guards the field pass: if its program fails to build, the fields read 0 and the stone goes dark.
    const built = builtOf(GREY_CUBE);
    const meanOf = (mt: Marble): number => withMaps(baker.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [128, 128], material: mt }), m => {
      const l = m.read('albedo', 0);
      let s = 0;
      for (let q = 0; q < l.w * l.h; q++) s += l.data[4 * q];
      return s / (l.w * l.h);
    });
    const off = meanOf(plain), on = meanOf({ ...plain, wash: 0.6, fracture: 0.4 });
    const lum = [plain.colours.base, plain.colours.vein, plain.colours.fine].map(c => linearColour(c)[0]);
    expect(Math.abs(on - off)).toBeGreaterThan(0.005);
    expect(on).toBeGreaterThanOrEqual(Math.min(...lum));
    expect(on).toBeLessThanOrEqual(Math.max(...lum));
  }, T);

  const planks: Geometry = { ...GREY_CUBE.geometry, erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] };
  const poured: Geometry = { ...planks, erasures: [...planks.erasures, { stroke: 'sk.h.0.0', near: [0.5, 0] }] };
  const veined = marble({ veins: 1, branching: 0.8, widthMm: 6 });
  // No per-piece variation: a joint's jump then depends only on the stone, not on which two pieces meet there.
  const swirled = marble({ ...MARBLE_PRESETS.verde, flowDeg: 35, variation: 0 });
  test.each([['endless planks', planks, veined], ['poured', poured, veined], ['poured swirl', poured, swirled], ['grey cube swirl', GREY_CUBE.geometry, swirled]] as const)('maps wrap without a seam: %s', (_n, g, m0) => {
    const built = builtOf({ ...GREY_CUBE, geometry: g });
    withMaps(baker.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [128, 128], material: m0 }), m => {
      for (const map of ['albedo', 'surface'] as MapName[]) {
        for (let k = 0; k <= 2; k++) {
          const l = m.read(map, k);
          for (let c = 0; c < 3; c++) {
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

  test('variation: 0 makes every piece alike; more spreads lightness and hue between pieces', () => {
    const built = builtOf(GREY_CUBE);
    const green = marble({ ...plain, colours: { base: '#44895c', vein: '#44895c', fine: '#44895c' } });
    const bake = (mt: Marble) => withMaps(baker.bake({ built, surface: surf({ extent: [4, 4] }), sizePx: [128, 128], material: mt }), m => m.read('albedo', 0));
    // A plain stone at 0 bakes the same whatever the seed (only the pieces' variation could tell them apart).
    expect(maxDiff(bake({ ...green, variation: 0, seed: 1 }), bake({ ...green, variation: 0, seed: 2 }))).toBe(0);
    const a = bake({ ...green, variation: 0 }), b = bake({ ...green, variation: 1 });
    let dg = 0, dh = 0;
    for (let q = 0; q < a.w * a.h; q++) {
      dg = Math.max(dg, Math.abs(b.data[4 * q + 1] - a.data[4 * q + 1]));
      dh = Math.max(dh, Math.abs((b.data[4 * q] - b.data[4 * q + 2]) - (a.data[4 * q] - a.data[4 * q + 2])));
    }
    expect(dg).toBeGreaterThan(0.02);
    expect(dh).toBeGreaterThan(0.005);
  }, T);

  test('swirl: graded inside its tones, the same twice, and dark↔light moves it', () => {
    // Guards the swirl pass: if its program fails to build, the mineral map reads 0 and the stone goes flat.
    const built = builtOf(GREY_CUBE);
    const bake = (mt: Marble) => withMaps(baker.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [128, 128], material: mt }), m => m.read('albedo', 0));
    const v = marble({ ...MARBLE_PRESETS.verde });
    const a = bake(v), b = bake(v);
    expect(maxDiff(a, b)).toBe(0);
    const g = (l: Level): number[] => Array.from({ length: l.w * l.h }, (_, q) => l.data[4 * q + 1]);
    const ga = g(a), lum = v.tones!.map(c => linearColour(c)[1]);
    const mean = (x: number[]): number => x.reduce((s, y) => s + y, 0) / x.length;
    expect(Math.min(...ga)).toBeGreaterThanOrEqual(Math.min(...lum) - 1e-3);
    expect(Math.max(...ga)).toBeLessThanOrEqual(Math.max(...lum) + 1e-3);
    expect(Math.max(...ga) - Math.min(...ga)).toBeGreaterThan(0.05); // folded layers, not a flat ground
    expect(mean(g(bake({ ...v, balance: 1 })))).toBeGreaterThan(mean(g(bake({ ...v, balance: 0 }))));
    expect(maxDiff(a, bake({ ...v, seed: v.seed + 1 }))).toBeGreaterThan(0.05);
  }, T);

  test('a large extent bakes or throws bake data too large', () => {
    const built = builtOf(preset('hex-penny'));
    try {
      // What can grow too large is the piece and vein data, which the texture size and surface don't change.
      // A wide joint keeps the sub-samples per texel low (they grow until one spans a joint's reach), so
      // SwiftShader, which runs this on the CPU, takes seconds rather than a minute.
      withMaps(baker.bake({ built, surface: surf({ extent: [16, 16], groutMm: 20, bevelMm: 20 }), sizePx: [64, 64], material: MARBLE_DEFAULT }), m => {
        expect(m.levels).toBeGreaterThan(1);
        expect(m.read('albedo', 0).w).toBe(64); // waits for the GPU, so the bake's work ends inside this test
      });
    } catch (e) {
      expect(String(e)).toMatch(/bake data too large/);
    }
  }, T);

  test('odd mip dimensions preserve marble alignment and mean across coarse levels', () => {
    const built = builtOf(GREY_CUBE);
    const m0 = marble({ ...MARBLE_PRESETS.carrara, variation: 0.3 });
    // 191 stays odd down the chain (191 → 95 → 47 → 23 → 11 → 5); exact fractional downsampling must not drift.
    withMaps(baker.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [256, 191], material: m0 }), m => {
      const l0 = m.read('albedo', 0);
      const meanR = (l: Level): number => {
        let s = 0;
        for (let q = 0; q < l.w * l.h; q++) s += l.data[4 * q];
        return s / (l.w * l.h);
      };
      const baseMean = meanR(l0);
      for (let k = 1; k <= 4; k++) {
        const lk = m.read('albedo', k);
        expect(Math.abs(meanR(lk) - baseMean), `level ${k}`).toBeLessThanOrEqual(0.015);
        for (let i = 0; i < lk.data.length; i++) expect(Number.isFinite(lk.data[i])).toBe(true);
      }
      expect(() => m.read('albedo', 0.5)).toThrow(RangeError);
    });
  }, T);

  test('wide veins at widthMm 40 bake cleanly and modulate surface roughness', () => {
    const built = builtOf(GREY_CUBE);
    const wide = marble({ veins: 1, branching: 1, widthMm: 40, contrast: 0.8, variation: 0, finish: 'polished' });
    withMaps(baker.bake({ built, surface: surf({ extent: [2, 2], groutMm: 0, bevelMm: 0 }), sizePx: [128, 128], material: wide }), m => {
      const sf = m.read('surface', 0);
      let lo = Infinity, hi = -Infinity;
      for (let q = 0; q < sf.w * sf.h; q++) {
        const r = sf.data[4 * q + 1];
        expect(Number.isFinite(r)).toBe(true);
        lo = Math.min(lo, r);
        hi = Math.max(hi, r);
      }
      expect(lo).toBeGreaterThanOrEqual(0.08 - 1e-3);
      expect(hi).toBeGreaterThan(0.08 + 0.02); // veins raise roughness above polished base
    });
  }, T);

  test('swirl combined with veins bakes deterministically with honed finish', () => {
    const built = builtOf(GREY_CUBE);
    const combo = marble({ ...MARBLE_PRESETS.verde, veins: 0.5, branching: 0.5, widthMm: 6, finish: 'honed', variation: 0.4 });
    const run = () => withMaps(baker.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [128, 128], material: combo }), m => ({
      albedo: m.read('albedo', 0),
      surface: m.read('surface', 0),
    }));
    const a = run(), b = run();
    expect(maxDiff(a.albedo, b.albedo)).toBe(0);
    expect(maxDiff(a.surface, b.surface)).toBe(0);
    for (let i = 0; i < a.albedo.data.length; i++) expect(Number.isFinite(a.albedo.data[i])).toBe(true);
  }, T);

  test('warm() resolves cleanly without leaving a render target bound', async () => {
    const r = renderer();
    const prev = r.getRenderTarget();
    await baker.warm();
    expect(r.getRenderTarget()).toBe(prev);
  }, T);

  test('cached marble fields survive WebGL context loss and restore identically', async () => {
    const canvas = document.createElement('canvas');
    const r = new WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false });
    const b = createBaker(r);
    const waitEv = (type: string): Promise<void> => new Promise(res => canvas.addEventListener(type, e => { e.preventDefault(); res(); }, { once: true }));
    try {
      const built = builtOf(GREY_CUBE);
      const reqs = [
        { name: 'veined', material: marble({ ...MARBLE_PRESETS.carrara }) },
        { name: 'swirl', material: marble({ ...MARBLE_PRESETS.verde }) },
      ];
      const readAll = () => reqs.map(({ material }) =>
        withMaps(b.bake({ built, surface: surf({ extent: [2, 2] }), sizePx: [64, 64], material }), m => m.read('albedo', 0)));
      const before = readAll();

      const ext = r.getContext().getExtension('WEBGL_lose_context');
      expect(ext).not.toBeNull();
      const lost = waitEv('webglcontextlost');
      ext!.loseContext();
      await lost;
      await new Promise(res => setTimeout(res, 0));
      const back = waitEv('webglcontextrestored');
      ext!.restoreContext();
      await back;

      const after = readAll();
      reqs.forEach(({ name }, i) => {
        expect(maxDiff(after[i], before[i]), name).toBe(0);
      });
    } finally {
      b.dispose();
      r.dispose();
      r.forceContextLoss();
    }
  }, T);
});
