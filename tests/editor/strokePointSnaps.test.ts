// Stroke-point snaps in the editor: offered near the cursor in every period copy, normalised with
// the stroke, protected from deletion like x-snaps, and carried through repeat changes.

import { describe, expect, test } from 'vitest';
import { hitEdge, type EdgeHit } from '../../src/editor/hit';
import type { Built } from '../../src/editor/kernelClient';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { setRepeat } from '../../src/editor/skeletonEdits';
import { nearestSnap, normalizeStroke, snapsNear, type Snap } from '../../src/editor/snaps';
import { eraseWhole } from '../../src/editor/tools/erase';
import { resolveStrokes } from '../../src/kernel/instantiate';
import { buildArrangement, fromLattice, intersectionSnapCandidates, type Geometry, type SnapRef, type Stroke, type Vec2 } from '../../src/kernel';
import { arc, g, seg } from '../kernel/helpers';

const P = (s: string, f: [number, number], near: Vec2): SnapRef => ({ k: 'p', s, f, near });
const stamp = <T extends object>(x: T, seq: number): T => ({ ...x, seq });
const recipe = (strokes: Stroke[], repeat: [number, number] = [1, 1]): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, repeat, strokes } });
function builtOf(geometry: Geometry): Built {
  const arrangement = buildArrangement(geometry);
  const { O, A, B } = arrangement.domain;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]], ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  const snaps = intersectionSnapCandidates(geometry, [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]);
  return { geometry, arrangement, snaps, cellSymmetries: [], ms: 0 };
}
const ring = stamp(arc('u1', g(0, 0, [1, 2], [1, 2]), g(0, 0, [3, 4], [1, 2])), 1); // centre (150,150), r 75
const spoke = stamp(seg('u2', P('u1', [1, 4], [0.5, 0.75]), g(0, 0, [1, 2], [1, 1])), 2); // circle top → top edge midpoint

describe('stroke-point snaps in the editor', () => {
  test('offered near the cursor in a period copy, and the ref resolves to its point there', () => {
    const r = recipe([ring]);
    const b = builtOf(r.geometry);
    const cursor: Vec2 = [150 + 300, 225 + 300]; // the circle's top in copy (1,1)
    const s = nearestSnap(snapsNear(r, b, cursor, 5), cursor)!;
    expect(s.ref.k).toBe('p');
    expect(Math.hypot(s.p[0] - cursor[0], s.p[1] - cursor[1])).toBeLessThan(1e-6);
    const made = recipe([ring, seg('t', s.ref, g(2, 2, [0, 1], [0, 1]))]);
    const a = resolveStrokes(made.geometry).resolved.find(x => x.stroke === 't')!.curves[0];
    expect(a.kind === 'seg' && Math.hypot(a.a[0] - cursor[0], a.a[1] - cursor[1])).toBeLessThan(1e-6);
  });

  test('a grid snap, then an x-snap, wins over a stroke point at the same place', () => {
    const p: Snap = { ref: P('u1', [0, 1], [0.75, 0.5]), p: [225, 150] };
    const x: Snap = { ref: { k: 'x', a: 'u1', b: 'u9', near: [0.75, 0.5] }, p: [225, 150] };
    const gr: Snap = { ref: g(0, 0, [3, 4], [1, 2]), p: [225, 150] };
    expect(nearestSnap([p, x], [225, 150])).toBe(x);
    expect(nearestSnap([p, x, gr], [225, 150])).toBe(gr);
  });

  test('normalising a stroke shifts its p-snaps by the same whole periods', () => {
    const r = recipe([ring]);
    const far = seg('t', P('u1', [1, 4], [2.5, 1.75]), g(2, 1, [0, 1], [0, 1]));
    const n = normalizeStroke(r, far);
    expect(n.kind === 'seg' && n.p).toEqual(P('u1', [1, 4], [0.5, 0.75]));
  });

  test('a stroke named by a p-snap becomes a guide instead of going', () => {
    const r = recipe([ring, spoke]);
    const arr = buildArrangement(r.geometry);
    const hit = hitEdge(arr, r, fromLattice(r.geometry.skeleton, [0.5 + 0.25 * Math.SQRT1_2, 0.5 - 0.25 * Math.SQRT1_2]), 5);
    expect(hit?.kind).toBe('edge');
    const next = eraseWhole(r, arr, hit as EdgeHit);
    expect(next.geometry.strokes.find(s => s.id === 'u1')?.guide).toBe(true);
    expect(buildArrangement(next.geometry).notices).toEqual([]);
  });

  test('repeat grow keeps every copy on its own circle, and shrinking back gives the original build', () => {
    const r = recipe([ring, spoke]);
    const grown = setRepeat(r, 2, 2, builtOf(r.geometry));
    if ('error' in grown) throw new Error(grown.error);
    const ga = buildArrangement(grown.recipe.geometry);
    expect(ga.notices).toEqual([]);
    expect(ga.torus.faces.length).toBe(4 * buildArrangement(r.geometry).torus.faces.length);
    for (const s of grown.recipe.geometry.strokes) {
      if (s.kind !== 'seg' || s.p.k !== 'p') continue;
      expect(grown.recipe.geometry.strokes.some(t => t.id === (s.p as Extract<SnapRef, { k: 'p' }>).s && t.kind === 'arc')).toBe(true);
    }
    const back = setRepeat(grown.recipe, 1, 1);
    if ('error' in back) throw new Error(back.error);
    expect(buildArrangement(back.recipe.geometry)).toEqual(buildArrangement(r.geometry));
  });

  test('repeat grow: where neighbouring circles touch, the copy is the one whose fraction lands there', () => {
    const inscribed = stamp(arc('u1', g(0, 0, [1, 2], [1, 2]), g(0, 0, [1, 2], [1, 1])), 1); // r ½ cell: touches its neighbours
    const fromLeft = stamp(seg('u2', P('u1', [1, 2], [0, 0.5]), g(0, 0, [1, 2], [1, 1])), 2);   // (0,150) → (150,300)
    const fromRight = stamp(seg('u3', P('u1', [0, 1], [1, 0.5]), g(0, 0, [1, 2], [0, 1])), 3);  // (300,150) → (150,0)
    const r = recipe([inscribed, fromLeft, fromRight]);
    const faces = buildArrangement(r.geometry).torus.faces.length;
    for (const [n, m] of [[2, 1], [1, 2], [2, 2]] as const) {
      const grown = setRepeat(r, n, m, builtOf(r.geometry));
      if ('error' in grown) throw new Error(grown.error);
      const a = buildArrangement(grown.recipe.geometry);
      expect(a.notices).toEqual([]);
      expect(a.torus.faces.length, `${n}×${m}`).toBe(n * m * faces);
    }
  });

  test('repeat grow: an x-snap where neighbouring circles touch keeps its crossing (both copies share the tangent there, so either crosses b)', () => {
    const inscribed = stamp(arc('u1', g(0, 0, [1, 2], [1, 2]), g(0, 0, [1, 2], [1, 1])), 1); // touches its neighbours at (0,150), (300,150)
    const bar = stamp(seg('u2', g(0, 0, [3, 4], [1, 2]), g(1, 0, [1, 4], [1, 2])), 2);         // y = 150 through the touch point
    const X: SnapRef = { k: 'x', a: 'u1', b: 'u2', near: [1, 0.5] };
    const XX: SnapRef = { k: 'x', a: 'u2', b: 'u1', near: [1, 0.5] };
    for (const from of [X, XX]) {
      const spoke = stamp(seg('u3', from, g(0, 0, [1, 2], [1, 1])), 3); // (300,150) → (150,300)
      const r = recipe([inscribed, bar, spoke]);
      const base = buildArrangement(r.geometry);
      expect(base.notices).toEqual([]);
      for (const [n, m] of [[2, 1], [1, 2], [2, 2]] as const) {
        const grown = setRepeat(r, n, m, builtOf(r.geometry));
        if ('error' in grown) throw new Error(grown.error);
        const a = buildArrangement(grown.recipe.geometry);
        expect(a.notices).toEqual([]);
        expect(a.torus.faces.length, `${from.a} ${n}×${m}`).toBe(n * m * base.torus.faces.length);
      }
    }
  });
});
