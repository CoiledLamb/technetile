/// <reference types="vite/client" />
// GPU test fixtures: recipes built in the browser by calling the kernel directly (no worker), and
// small readers over baked maps.

import { WebGLRenderer } from 'three';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import type { Built } from '../../src/editor/kernelClient';
import { buildArrangement, type Geometry, type Vec2 } from '../../src/kernel';
import { sceneOf } from '../../src/editor/scene';
import type { BakedMaps, MapName } from '../../src/bake/baker';

const library = import.meta.glob<{ recipe: Recipe }>('../../starters/library/*.json', { eager: true, import: 'default' });

/** A built-in library preset by file name, e.g. 'ogee'. */
export function preset(name: string): Recipe {
  const hit = Object.entries(library).find(([path]) => path.endsWith(`/${name}.json`));
  if (!hit) throw new Error(`no preset ${name}`);
  return hit[1].recipe;
}

export function builtOf(r: Recipe | Geometry): Built {
  const geometry = 'geometry' in r ? r.geometry : r;
  return { geometry, arrangement: buildArrangement(geometry), snaps: [], cellSymmetries: [], ms: 0 };
}

export { GREY_CUBE };

/** A plain square grid of `cellMm` cells: joints only. */
export function squareGrid(cellMm: number): Geometry {
  return { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, cellMm: [cellMm, cellMm] } };
}

/**
 * A square grid of `cellMm` cells crossed by a groove at x = cellMm/2 and an inlay at y = cellMm/2,
 * both periodic lines.
 */
export function rolesGrid(cellMm: number): Geometry {
  const g = (u: [number, number], v: [number, number]) => ({ k: 'g' as const, i: 0, j: 0, u, v });
  return {
    ...squareGrid(cellMm),
    strokes: [
      { id: 'groove', kind: 'line', p: g([1, 2], [0, 1]), dir: [0, 1], seq: 1 },
      { id: 'inlay', kind: 'line', p: g([0, 1], [1, 2]), dir: [1, 0], seq: 2 },
    ],
    roles: [
      { at: { stroke: 'groove', near: [0.5, 0.25], seq: 3 }, role: 'groove' },
      { at: { stroke: 'groove', near: [0.5, 0.75], seq: 4 }, role: 'groove' },
      { at: { stroke: 'inlay', near: [0.25, 0.5], seq: 5 }, role: 'inlay' },
      { at: { stroke: 'inlay', near: [0.75, 0.5], seq: 6 }, role: 'inlay' },
    ],
  };
}

/** Points where two curves leave in the same direction (a 0° tip between them), with that direction. */
export function cusps(b: Built): { p: Vec2; dir: Vec2 }[] {
  const ends: { p: Vec2; dir: Vec2 }[] = [];
  for (const c of sceneOf(b.arrangement).edges.flatMap(e => e.curves)) {
    if (c.kind === 'seg') {
      const l = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]), u: Vec2 = [(c.b[0] - c.a[0]) / l, (c.b[1] - c.a[1]) / l];
      ends.push({ p: c.a, dir: u }, { p: c.b, dir: [-u[0], -u[1]] });
    } else {
      ends.push({ p: [c.c[0] + c.r * Math.cos(c.t0), c.c[1] + c.r * Math.sin(c.t0)], dir: [-Math.sin(c.t0), Math.cos(c.t0)] });
      ends.push({ p: [c.c[0] + c.r * Math.cos(c.t1), c.c[1] + c.r * Math.sin(c.t1)], dir: [Math.sin(c.t1), -Math.cos(c.t1)] });
    }
  }
  const out: { p: Vec2; dir: Vec2 }[] = [];
  for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
    const a = ends[i], b2 = ends[j];
    if (Math.hypot(a.p[0] - b2.p[0], a.p[1] - b2.p[1]) < 1e-6 && a.dir[0] * b2.dir[0] + a.dir[1] * b2.dir[1] > 1 - 1e-9) out.push(a);
  }
  return out;
}

let shared: WebGLRenderer | null = null;
export function renderer(): WebGLRenderer {
  shared ??= new WebGLRenderer({ canvas: document.createElement('canvas') });
  return shared;
}

export interface Level { w: number; h: number; data: Float32Array }

/** Channel c (0 R … 3 A) of the texel (i, j). */
export const texel = (l: Level, i: number, j: number, c = 0): number => l.data[(j * l.w + i) * 4 + c];

/** Channel c of the texel containing the point (x, y) mm of a level spanning extentMm. */
export function at(l: Level, extentMm: [number, number], x: number, y: number, c = 0): number {
  const i = Math.min(l.w - 1, Math.floor((x / extentMm[0]) * l.w));
  const j = Math.min(l.h - 1, Math.floor((y / extentMm[1]) * l.h));
  return texel(l, i, j, c);
}

/** The level box-averaged n × n (its size must divide by n). */
export function boxDown(l: Level, n: number): Level {
  const w = l.w / n, h = l.h / n;
  if (!Number.isInteger(w) || !Number.isInteger(h)) throw new Error(`${l.w}×${l.h} does not divide by ${n}`);
  const data = new Float32Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) for (let c = 0; c < 4; c++) {
    let s = 0;
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) s += texel(l, i * n + a, j * n + b, c);
    data[(j * w + i) * 4 + c] = s / (n * n);
  }
  return { w, h, data };
}

export function meanAbsDiff(a: Level, b: Level, c: number): number {
  let s = 0;
  for (let q = 0; q < a.w * a.h; q++) s += Math.abs(a.data[q * 4 + c] - b.data[q * 4 + c]);
  return s / (a.w * a.h);
}

export function channel(l: Level, c: number): number[] {
  const out: number[] = [];
  for (let q = 0; q < l.w * l.h; q++) out.push(l.data[q * 4 + c]);
  return out;
}

export const MAP_NAMES: MapName[] = ['height', 'albedo', 'surface', 'normal', 'ao'];

/** Bakes, runs `fn`, and always disposes the maps. */
export function withMaps<T>(maps: BakedMaps | null, fn: (m: BakedMaps) => T): T {
  if (maps === null) throw new Error('bake returned null');
  try { return fn(maps); } finally { maps.dispose(); }
}
