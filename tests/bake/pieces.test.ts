/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest';
import { instanceAt, packPieces, pieceKeys, edgeDist, type PackedPieces } from '../../src/bake/pieces';
import { slabSize } from '../../src/bake/veins';
import { MARBLE_DEFAULT, type Marble } from '../../src/editor/material';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { buildArrangement, fromLattice, locateFace, type Arrangement, type Geometry, type Stroke, type Vec2 } from '../../src/kernel';
import { mulberry32 } from '../../src/kernel/fuzz';

const library = Object.entries(import.meta.glob<{ recipe: Recipe }>('../../starters/library/*.json', { eager: true, import: 'default' }))
  .filter(([, v]) => v && v.recipe)
  .map(([path, v]) => ({ name: path.slice(path.lastIndexOf('/') + 1, -5), recipe: v.recipe }));
const all = [{ name: 'grey-cube', recipe: GREY_CUBE }, ...library];

function pack(arr: Arrangement, extent: [number, number], m: Marble = MARBLE_DEFAULT): PackedPieces {
  const ext: [number, number] = [arr.rect!.wMm * extent[0], arr.rect!.hMm * extent[1]];
  return packPieces(arr, ext, m, slabSize(ext));
}
const pieceOfFace = (arr: Arrangement): number[] => {
  const out: number[] = [];
  arr.classified.physicalPieces.forEach((pp, id) => { for (const f of pp.faces) out[f] = id; });
  return out;
};
/** Distance from p to the nearest edge copy in the pack (brute force). */
const nearestEdge = (pk: PackedPieces, x: number, y: number): number => {
  let d = Infinity;
  for (let e = 0; e < pk.count; e++) d = Math.min(d, edgeDist(pk.edges, 8 * e, x, y).d);
  return d;
};

describe('packPieces', () => {
  test('there are library starters', () => expect(library.length).toBeGreaterThan(15));

  test.each(all)('oracle: $name', ({ recipe }) => {
    const arr = buildArrangement(recipe.geometry);
    if (arr.rect === null) return;
    const pk = pack(arr, [2, 2]);
    const pof = pieceOfFace(arr);
    const rng = mulberry32(42);
    const lim = 2 * (Math.hypot(...arr.period.A) + Math.hypot(...arr.period.B));
    let n = 0;
    for (let tries = 0; n < 500 && tries < 20000; tries++) {
      const x = rng() * pk.extentMm[0], y = rng() * pk.extentMm[1];
      if (nearestEdge(pk, x, y) < 0.5) continue;
      n++;
      const f = locateFace(arr, [x, y]);
      expect(f).toBeGreaterThanOrEqual(0);
      const got = instanceAt(pk, [x, y]);
      expect(got, `${x},${y}`).not.toBeNull();
      expect(pk.pieceOfInstance[got!.inst], `${x},${y}`).toBe(pof[f]);
      const piece = arr.classified.physicalPieces[pof[f]];
      if (piece.wraps.length === 0) expect(Math.hypot(x - got!.ref[0], y - got!.ref[1])).toBeLessThan(lim);
    }
    expect(n).toBe(500);
  });

  test.each(all)('stable keys: $name', ({ recipe }) => {
    const g = recipe.geometry;
    const arr = buildArrangement(g);
    const keys = pieceKeys(arr);
    expect(pieceKeys(buildArrangement(structuredClone(g)))).toEqual(keys);
    // One segment across one cell, from a quarter to three quarters of its diagonal.
    const stroke: Stroke = { id: 'cut', kind: 'seg', p: { k: 'g', i: 0, j: 0, u: [1, 5], v: [1, 3] }, q: { k: 'g', i: 0, j: 0, u: [3, 5], v: [2, 3] } } as Stroke;
    const g2: Geometry = { ...g, strokes: [...g.strokes, { ...stroke, seq: 1 + Math.max(0, ...g.strokes.map(s => s.seq ?? 0), ...g.erasures.map(e => e.seq ?? 0), ...g.roles.map(r => r.at.seq ?? 0)) }] };
    let arr2: Arrangement;
    try { arr2 = buildArrangement(g2); } catch { return; }
    // The old faces the stroke touches, sampled densely along it and just to either side.
    const a = fromLattice(g.skeleton, [0.2, 1 / 3]), b = fromLattice(g.skeleton, [0.6, 2 / 3]);
    const touched = new Set<number>();
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
    for (let t = -0.01; t <= 1.01; t += 0.5 / len) for (const off of [-1, 0, 1]) {
      const p: Vec2 = [a[0] + t * (b[0] - a[0]) + off * nx, a[1] + t * (b[1] - a[1]) + off * ny];
      const f = locateFace(arr, p);
      if (f >= 0) touched.add(f);
    }
    const pof = pieceOfFace(arr);
    const touchedPieces = new Set([...touched].map(f => pof[f]));
    const after = new Map<number, number>();
    for (const k of pieceKeys(arr2)) after.set(k, (after.get(k) ?? 0) + 1);
    let kept = 0;
    keys.forEach((k, id) => {
      if (touchedPieces.has(id)) return;
      expect(after.get(k) ?? 0, `piece ${id}`).toBeGreaterThan(0);
      after.set(k, after.get(k)! - 1);
      kept++;
    });
    expect(kept + touchedPieces.size).toBe(keys.length);
  });

  test('copies of a piece get different windows', () => {
    const pk = pack(buildArrangement(GREY_CUBE.geometry), [2, 2]);
    expect(pk.instanceCount).toBe(4);
    const offs = new Set<string>();
    for (let i = 0; i < 4; i++) offs.add(`${pk.instances[8 * i]},${pk.instances[8 * i + 1]}`);
    expect(offs.size).toBe(4);
  });

  test('alignment 0 keeps every window at flow', () => {
    const arr = buildArrangement(library.find(s => s.name === 'herringbone')!.recipe.geometry);
    const pk = pack(arr, [2, 2], { ...MARBLE_DEFAULT, alignment: 0, flowDeg: 50 });
    for (let i = 0; i < pk.instanceCount; i++) expect(pk.instances[8 * i + 2]).toBeCloseTo(50 * Math.PI / 180, 6);
  });

  test('alignment 1 spreads windows over 180°', () => {
    const arr = buildArrangement(library.find(s => s.name === 'herringbone')!.recipe.geometry);
    const pk = pack(arr, [2, 2], { ...MARBLE_DEFAULT, alignment: 1, flowDeg: 0 });
    const rots = Array.from({ length: pk.instanceCount }, (_, i) => pk.instances[8 * i + 2]);
    expect(Math.max(...rots) - Math.min(...rots)).toBeGreaterThan(2);
    for (const r of rots) expect(Math.abs(r)).toBeLessThanOrEqual(Math.PI / 2 + 1e-6);
  });

  test('endless planks: one window per plank, tones per copy', () => {
    const g: Geometry = { ...GREY_CUBE.geometry, erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] };
    const arr = buildArrangement(g);
    expect(arr.classified.physicalPieces).toHaveLength(1);
    expect(arr.classified.physicalPieces[0].wraps.length).toBe(1);
    const pk = pack(arr, [2, 2]);
    expect(pk.instanceCount).toBe(2);
    expect([pk.instances[0], pk.instances[1], pk.instances[2]]).toEqual([pk.instances[8], pk.instances[9], pk.instances[10]]);
    expect(pk.instances[3]).not.toBe(pk.instances[11]);
    expect([pk.instances[4], pk.instances[12]]).toEqual([1, 1]);
    const hit = instanceAt(pk, [10, 150]);
    expect(hit?.ref).toEqual([0, 0]);
  });

  test('poured period: one instance everywhere', () => {
    const g: Geometry = { ...GREY_CUBE.geometry, erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }, { stroke: 'sk.h.0.0', near: [0.5, 0] }] };
    const arr = buildArrangement(g);
    expect(arr.classified.poured).toBe(true);
    const pk = pack(arr, [2, 2]);
    expect(pk.instanceCount).toBe(1);
    for (const p of [[0, 0], [123, 456], [599, 1]] as [number, number][]) expect(instanceAt(pk, p)).toEqual({ inst: 0, ref: [0, 0] });
  });

  test('timing: hex-truchet 4×4 at its auto extent', () => {
    const r = library.find(s => s.name === 'hex-truchet')!.recipe;
    const g: Geometry = { ...r.geometry, repeat: [4, 4] as [number, number] };
    const arr = buildArrangement(g);
    const ext: [number, number] = [Math.max(1, Math.round(1500 / arr.rect!.wMm)), Math.max(1, Math.round(1500 / arr.rect!.hMm))];
    const ts: number[] = [];
    for (let i = 0; i < 7; i++) { const t = performance.now(); pack(arr, ext); ts.push(performance.now() - t); }
    ts.sort((a, b) => a - b);
    const pk = pack(arr, ext);
    console.log('packPieces hex-truchet', ext, 'median ms', ts[3].toFixed(1), 'edges', pk.count, 'instances', pk.instanceCount, 'bins', pk.grid.nx, pk.grid.ny, 'items', pk.grid.items.length);
  });
});
