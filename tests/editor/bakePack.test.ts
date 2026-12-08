import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { periodCopies, curveOverflow } from '../../src/editor/copies';
import { bakeNote, bakeRect, packFor, periodNotice } from '../../src/editor/bakePack';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { sceneOf } from '../../src/editor/scene';
import { closestParam, translate } from '../../src/kernel/curves';
import { NO_RECT_NOTICE, type Curve, type Vec2 } from '../../src/kernel/index';
import { builtOf } from './construct';

const DIR = new URL('../../starters/library/', import.meta.url);
const preset = (f: string): Recipe => (JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) as { recipe: Recipe }).recipe;

// Edge count per preset, to pick the densest one that has a usable texture period.
const dense = readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'index.json')
  .map(f => { const b = builtOf(preset(f)); return { f, b, n: b.arrangement.torus.edges.length, ok: packFor(b, 5.5) !== null }; })
  .filter(x => x.ok).sort((a, b) => b.n - a.n)[0];

// Seeded LCG: the points are the same on every run.
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const cases: [string, Recipe][] = [['grey cube', GREY_CUBE], ['ogee', preset('ogee.json')], [`densest (${dense.f})`, preset(dense.f)]];

describe('packEdges', () => {
  test.each(cases.flatMap(([n, r]) => [[`${n}, reach 5.5`, r, 5.5], [`${n}, reach 40`, r, 40]] as [string, Recipe, number][]))('every edge within reach of a point is in its bin: %s', (_n, r, reach) => {
    const b = builtOf(r);
    const pk = packFor(b, reach)!;
    expect(pk).not.toBeNull();
    const { wMm: w, hMm: h } = pk.rect;
    const { A, B } = b.arrangement.period;
    const scene = sceneOf(b.arrangement);
    const all = scene.edges.flatMap(e => e.curves);
    const pad = 2 * reach + curveOverflow(all, { A, B, O: [0, 0] });
    const world: Curve[] = periodCopies({ A, B, O: [0, 0] }, [-pad, -pad], [w + pad, h + pad], Infinity)
      .flatMap(([i, j]) => all.map(c => translate(c, [i * A[0] + j * B[0], i * A[1] + j * B[1]])));
    const { nx, ny, starts, items } = pk.grid;
    const unpack = (id: number): Curve => {
      const o = id * 8, e = pk.edges;
      return e[o] === 0
        ? { kind: 'seg', a: [e[o + 2], e[o + 3]], b: [e[o + 4], e[o + 5]] }
        : { kind: 'arc', c: [e[o + 2], e[o + 3]], r: e[o + 4], t0: e[o + 5], t1: e[o + 6] };
    };
    const rand = rng(12345);
    for (let k = 0; k < 500; k++) {
      const pt: Vec2 = [rand() * w, rand() * h];
      let want = Infinity;
      for (const c of world) want = Math.min(want, closestParam(c, pt).dist);
      const bi = Math.min(nx - 1, Math.floor(pt[0] / (w / nx))), bj = Math.min(ny - 1, Math.floor(pt[1] / (h / ny)));
      let got = Infinity;
      for (let q = starts[bj * nx + bi]; q < starts[bj * nx + bi + 1]; q++) got = Math.min(got, closestParam(unpack(items[q]), pt).dist);
      if (want <= reach) expect(got, `point ${k}`).toBeCloseTo(want, 3);
    }
  });

  test('arcs are exact', () => {
    const b = builtOf(preset('ogee.json'));
    const pk = packFor(b, 5.5)!;
    const scene = sceneOf(b.arrangement);
    const { A, B } = b.arrangement.period;
    const arcs = scene.edges.flatMap(e => e.curves).filter(c => c.kind === 'arc');
    expect(arcs.length).toBeGreaterThan(0);
    const packed: number[][] = [];
    for (let id = 0; id < pk.count; id++) if (pk.edges[id * 8] === 1) packed.push([...pk.edges.subarray(id * 8, id * 8 + 8)]);
    expect(packed.length).toBeGreaterThan(0);
    // Every packed arc is some scene arc moved by a lattice offset.
    for (const p of packed) {
      const hit = arcs.some(a => {
        if (a.kind !== 'arc') return false;
        const i = Math.round(((p[2] - a.c[0]) * B[1] - (p[3] - a.c[1]) * B[0]) / (A[0] * B[1] - A[1] * B[0]));
        const j = Math.round(((p[3] - a.c[1]) * A[0] - (p[2] - a.c[0]) * A[1]) / (A[0] * B[1] - A[1] * B[0]));
        const t = translate(a, [i * A[0] + j * B[0], i * A[1] + j * B[1]]);
        return t.kind === 'arc' && Math.abs(t.c[0] - p[2]) < 1e-3 && Math.abs(t.c[1] - p[3]) < 1e-3
          && Math.abs(t.r - p[4]) < 1e-3 && Math.abs(t.t0 - p[5]) < 1e-5 && Math.abs(t.t1 - p[6]) < 1e-5;
      });
      expect(hit).toBe(true);
    }
  });

  test('roles encode', () => {
    const gr = (i: number, j: number, u: [number, number], v: [number, number]) => ({ k: 'g' as const, i, j, u, v });
    const s = { id: 'u1', kind: 'seg' as const, p: gr(0, 0, [0, 1], [0, 1]), q: gr(0, 0, [1, 1], [1, 1]), seq: 1 };
    const r: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, strokes: [s], roles: [
      { at: { stroke: 'sk.v.0.0', near: [1, 0.5], seq: 2 }, role: 'groove' },
      { at: { stroke: 'sk.h.0.0', near: [0.5, 1], seq: 3 }, role: 'inlay' },
    ] } };
    const b = builtOf(r);
    const scene = sceneOf(b.arrangement);
    const per = (role: string): number => scene.edges.filter(e => e.role === role).reduce((n, e) => n + e.curves.length, 0);
    expect(per('groove')).toBeGreaterThan(0);
    expect(per('inlay')).toBeGreaterThan(0);
    expect(per('joint')).toBeGreaterThan(0);
    const pk = packFor(b, 5.5)!;
    const names = ['joint', 'inlay', 'groove'];
    const dirs = names.map(n => scene.edges.filter(e => e.role === n).flatMap(e => e.curves).flatMap(c => c.kind === 'seg' ? [[c.b[0] - c.a[0], c.b[1] - c.a[1]]] : []));
    const got = [0, 0, 0];
    for (let id = 0; id < pk.count; id++) {
      const o = id * 8, role = pk.edges[o + 1];
      got[role]++;
      const d = [pk.edges[o + 4] - pk.edges[o + 2], pk.edges[o + 5] - pk.edges[o + 3]];
      expect(dirs[role].some(e => Math.abs(e[0] - d[0]) < 1e-3 && Math.abs(e[1] - d[1]) < 1e-3), `edge ${id} as ${names[role]}`).toBe(true);
    }
    expect(got.every(n => n > 0)).toBe(true);
  });

  test('no rectangular period packs nothing', () => {
    const real = builtOf(GREY_CUBE);
    expect(packFor({ ...real, arrangement: { ...real.arrangement, rect: null } }, 5.5)).toBeNull();
    expect(packFor({ ...real, arrangement: { ...real.arrangement, notices: ['texture period covers 100 cells (> 64)'] } }, 5.5)).toBeNull();
  });

  test('bakeRect is the rect packFor packs over, null in the same cases', () => {
    const real = builtOf(GREY_CUBE);
    expect(bakeRect(real)).toEqual({ wMm: real.arrangement.rect!.wMm, hMm: real.arrangement.rect!.hMm });
    expect(packFor(real, 5.5)!.rect).toEqual(bakeRect(real));
    expect(bakeRect({ ...real, arrangement: { ...real.arrangement, rect: null } })).toBeNull();
    expect(bakeRect({ ...real, arrangement: { ...real.arrangement, notices: ['texture period covers 100 cells (> 64)'] } })).toBeNull();
  });

  test('periodNotice is the kernel notice bakeRect refuses on', () => {
    const real = builtOf(GREY_CUBE);
    expect(periodNotice(real.arrangement)).toBeNull();
    const big = 'texture period covers 100 cells (> 64)';
    expect(periodNotice({ ...real.arrangement, notices: ['some other notice', big] })).toBe(big);
  });

  test('bakeNote: the kernel notice for a build that bakes nothing, null for one that bakes', () => {
    const real = builtOf(GREY_CUBE);
    expect(bakeNote(real)).toBeNull();
    const big = 'texture period covers 100 cells (> 64)';
    expect(bakeNote({ ...real, arrangement: { ...real.arrangement, notices: [big] } })).toBe(big);
    expect(bakeNote({ ...real, arrangement: { ...real.arrangement, rect: null, notices: [NO_RECT_NOTICE] } })).toBe(NO_RECT_NOTICE);
    expect(bakeNote({ ...real, arrangement: { ...real.arrangement, rect: null, notices: [] } }), 'no notice given').toBe(NO_RECT_NOTICE);
  });
});
