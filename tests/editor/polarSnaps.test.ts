// Polar snaps: with circleSteps N set, k/N points round every full circle (from 0° and from 90°),
// as stroke-point refs the kernel resolves exactly.

import { describe, expect, test } from 'vitest';
import type { Built } from '../../src/editor/kernelClient';
import { GREY_CUBE, parseRecipe, type Recipe } from '../../src/editor/recipe';
import { setCircleSteps } from '../../src/editor/skeletonEdits';
import { nearestSnap, polarSnaps, snapsNear } from '../../src/editor/snaps';
import { replicate } from '../../src/editor/symmetry';
import { buildArrangement, intersectionSnapCandidates, type Geometry, type SnapRef, type Stroke, type Vec2 } from '../../src/kernel';
import { arc, g, seg } from '../kernel/helpers';

const stamp = <T extends object>(x: T, seq: number): T => ({ ...x, seq });
const recipe = (strokes: Stroke[], circleSteps?: number): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, strokes }, ...(circleSteps ? { circleSteps } : {}) });
function builtOf(geometry: Geometry): Built {
  const arrangement = buildArrangement(geometry);
  const { O, A, B } = arrangement.domain;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]], ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  const snaps = intersectionSnapCandidates(geometry, [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]);
  const cellSymmetries = buildArrangement({ skeleton: geometry.skeleton, repeat: [1, 1], strokes: [], erasures: [], roles: [] }).classified.symmetries;
  return { geometry, arrangement, snaps, cellSymmetries, ms: 0 };
}
const ring = stamp(arc('u1', g(0, 0, [1, 2], [1, 2]), g(0, 0, [1, 1], [1, 2])), 1); // centre (150,150), r 150
const at = (deg: number): Vec2 => [150 + 150 * Math.cos((deg * Math.PI) / 180), 150 + 150 * Math.sin((deg * Math.PI) / 180)];
const snapAt = (r: Recipe, b: Built, q: Vec2) => nearestSnap(snapsNear(r, b, q, 3), q);

describe('polar snaps', () => {
  test('off by default: only the lattice steps (every 45° on □)', () => {
    const r = recipe([ring]);
    expect(polarSnaps(r, builtOf(r.geometry))).toEqual([]);
    expect(snapAt(r, builtOf(r.geometry), at(72))).toBeNull();
  });

  test('N = 5 offers the pentagon lying (0°, 72°, …) and standing (90°, 162°, …), lattice steps left to the worker', () => {
    const r = recipe([ring], 5);
    const b = builtOf(r.geometry);
    const ps = polarSnaps(r, b);
    const fs = ps.map(s => (s.ref as Extract<SnapRef, { k: 'p' }>).f).map(([n, d]) => (n / d) * 360).sort((x, y) => x - y);
    // 0° and 90° are lattice steps (the worker's), so 8 new points: 72 144 162 216 234 288 306 18
    expect(fs.map(x => Math.round(x))).toEqual([18, 72, 144, 162, 216, 234, 288, 306]);
    for (const deg of [72, 162, 234]) {
      const s = snapAt(r, b, at(deg))!;
      expect(s.ref.k).toBe('p');
      expect(Math.hypot(s.p[0] - at(deg)[0], s.p[1] - at(deg)[1])).toBeLessThan(1e-9);
    }
  });

  test('a pentagon drawn on polar snaps builds exactly: five equal sides, no notices', () => {
    let r = recipe([ring], 5);
    const b = builtOf(r.geometry);
    const pts = [90, 162, 234, 306, 18].map(d => snapAt(r, b, at(d))!);
    expect(pts.every(Boolean)).toBe(true);
    const sides = pts.map((p, k) => stamp(seg(`s${k}`, p.ref, pts[(k + 1) % 5].ref), 2 + k));
    r = { ...r, geometry: { ...r.geometry, strokes: [ring, ...sides] } };
    const arr = buildArrangement(r.geometry);
    expect(arr.notices).toEqual([]);
    const len = sides.map((_, k) => Math.hypot(pts[k].p[0] - pts[(k + 1) % 5].p[0], pts[k].p[1] - pts[(k + 1) % 5].p[1]));
    for (const l of len) expect(l).toBeCloseTo(2 * 150 * Math.sin(Math.PI / 5), 9);
  });

  test('mirror copies of a polar-snapped stroke find polar snaps too', () => {
    const r = recipe([ring], 5);
    const b = builtOf(r.geometry);
    const p = snapAt(r, b, at(18))!, q = snapAt(r, b, at(90))!; // a side from 18° to the top
    const s = stamp(seg('s1', p.ref, q.ref), 2);
    const { strokes, skipped } = replicate(r, b, s, 'mirror');
    expect(skipped).toBe(0);
    expect(strokes).toHaveLength(2); // the side and its mirror image (162° to the top)
  });

  test('N = 16 on △ (whose own 12 steps cover 0°, 90°) adds the 22.5° family only', () => {
    const tri: Recipe = { ...recipe([]), geometry: { ...GREY_CUBE.geometry, skeleton: { lattice: 'triangle', cellMm: [300, 300], rotationDeg: 0, drop: [0, 1] }, strokes: [stamp(arc('u1', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [0, 1])), 1)] }, circleSteps: 16 };
    const ps = polarSnaps(tri, builtOf(tri.geometry));
    expect(ps).toHaveLength(16 - 4); // 0, 90, 180, 270 are lattice steps
  });

  test('setCircleSteps: the lattice count clears it, out of range is a no-op, and it parses back', () => {
    const r = recipe([ring]);
    expect(setCircleSteps(r, 8)).toBe(r);
    const r7 = setCircleSteps(r, 7);
    expect(r7.circleSteps).toBe(7);
    expect('circleSteps' in setCircleSteps(r7, 8)).toBe(false);
    expect(setCircleSteps(r7, 2)).toBe(r7);
    expect(setCircleSteps(r7, 37)).toBe(r7);
    expect(setCircleSteps(r7, 7.5)).toBe(r7);
    expect(parseRecipe(JSON.parse(JSON.stringify(r7)))).toEqual({ recipe: r7 });
    expect(parseRecipe({ ...r7, circleSteps: 40 })).toEqual({ error: 'bad circleSteps' });
    expect(parseRecipe(JSON.parse(JSON.stringify(r)))).toEqual({ recipe: r }); // absent stays absent
  });
});
