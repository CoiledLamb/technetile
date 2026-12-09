import { describe, expect, test } from 'vitest';
import { DEFAULT_SURFACE } from '../../src/editor/surface';
import type { Built } from '../../src/editor/kernelClient';
import type { Recipe } from '../../src/editor/recipe';
import { nearestSnap, normalizeStroke, shownDensity, snapsNear, type Snap } from '../../src/editor/snaps';
import { GREY_CUBE } from '../../src/editor/recipe';
import { buildArrangement, intersectionSnapCandidates, type Geometry, type SnapRef, type Stroke, type Vec2 } from '../../src/kernel';
import { resolveStrokes } from '../../src/kernel/instantiate';
import { g, seg, sq, withStrokes } from '../kernel/helpers';
import { starters } from './starters';

const starter = (name: string): Geometry => starters.find(s => s.name === `${name}.json`)!.geometry;

function builtOf(geometry: Geometry): Built {
  const arrangement = buildArrangement(geometry);
  const { O, A, B } = arrangement.domain;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]], ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  const snaps = intersectionSnapCandidates(geometry, [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]);
  return { geometry, arrangement, snaps, cellSymmetries: [], ms: 0 };
}
const recipeOf = (geometry: Geometry, snapDensity: 2 | 3 | 4 = 2): Recipe => ({ version: 1, geometry, snapDensity, surface: DEFAULT_SURFACE });
const copyCentre = (b: Built, i: number, j: number): Vec2 => {
  const { O, A, B } = b.arrangement.period;
  return [O[0] + (i + 0.5) * A[0] + (j + 0.5) * B[0], O[1] + (i + 0.5) * A[1] + (j + 0.5) * B[1]];
};
const FAR = g(30, 31, [1, 2], [1, 2]);
const withUser = (geom: Geometry): Geometry => withStrokes(geom, [seg('u1', g(0, 0, [0, 1], [0, 1]), g(1, 1, [1, 2], [1, 2]))]);

describe('snapsNear', () => {
  test('every snap re-resolves to its point', () => {
    for (const name of ['running-bond', 'trihex', 'fish-scale']) {
      const geom = withUser(starter(name));
      const b = builtOf(geom), r = recipeOf(geom);
      const tol = b.arrangement.domain.tolMm;
      for (const [ci, cj] of [[0, 0], [7, -5]]) {
        const c = copyCentre(b, ci, cj);
        const snaps = snapsNear(r, b, c, 0.7 * Math.hypot(...b.arrangement.period.A), {});
        expect(snaps.length).toBeGreaterThan(5);
        expect(snaps.some(s => s.ref.k === 'x')).toBe(true);
        for (const s of snaps) {
          const probe = withStrokes(geom, [seg('probe', s.ref, FAR)]);
          const res = resolveStrokes(probe).resolved.find(x => x.stroke === 'probe')!;
          const e = res.curves[0];
          if (e.kind !== 'seg') throw new Error('not a seg');
          expect(Math.hypot(e.a[0] - s.p[0], e.a[1] - s.p[1]), `${name} ${JSON.stringify(s.ref)}`).toBeLessThanOrEqual(tol);
        }
      }
    }
  });

  test('drawing far away equals drawing at home', () => {
    const geom = withUser(starter('running-bond'));
    const b = builtOf(geom), r = recipeOf(geom);
    const R = 0.7 * Math.hypot(...b.arrangement.period.A);
    const { A, B } = b.arrangement.period;
    const homeSnaps = snapsNear(r, b, copyCentre(b, 0, 0), R);
    const homeA = homeSnaps.find(s => s.ref.k === 'g')!;
    const homeB = homeSnaps.find(s => s.ref.k === 'x')!;
    // build the strokes through snaps found in the far copy
    const farStroke = ((): Stroke => {
      const c = copyCentre(b, 40, -40);
      const snaps = snapsNear(r, b, c, R);
      const sh = (h: Snap): Snap => snaps.find(s => Math.hypot(s.p[0] - (h.p[0] + 40 * A[0] - 40 * B[0]), s.p[1] - (h.p[1] + 40 * A[1] - 40 * B[1])) < 1e-6 && s.ref.k === h.ref.k)!;
      return normalizeStroke(r, { id: 'n', kind: 'seg', p: sh(homeA).ref, q: sh(homeB).ref });
    })();
    const homeStroke = normalizeStroke(r, { id: 'n', kind: 'seg', p: homeA.ref, q: homeB.ref });
    const hashOf = (s: Stroke): string => buildArrangement(withStrokes(geom, [s])).hash;
    expect(hashOf(farStroke)).toBe(hashOf(homeStroke));
    expect((farStroke as { p: SnapRef }).p).toEqual((homeStroke as { p: SnapRef }).p);
    for (const ref of [(farStroke as { p: SnapRef }).p, (farStroke as { q: SnapRef }).q]) {
      const nums = ref.k === 'g' ? [ref.i, ref.j] : ref.near;
      for (const n of nums) expect(Math.abs(n)).toBeLessThanOrEqual(64);
    }
  });

  test('grid beats intersection when coincident', () => {
    const geom: Geometry = { skeleton: sq(300, 300), repeat: [1, 1], strokes: [], erasures: [], roles: [] };
    const b = builtOf(geom), r = recipeOf(geom);
    const snaps = snapsNear(r, b, [1, 1], 60);
    const atCorner = snaps.filter(s => Math.hypot(s.p[0], s.p[1]) < 1e-3);
    expect(atCorner.some(s => s.ref.k === 'x')).toBe(true);
    expect(atCorner.some(s => s.ref.k === 'g')).toBe(true);
    // the x snap alone is nearer to the cursor than nothing, but with the grid one present the grid wins
    const x = atCorner.find(s => s.ref.k === 'x')!;
    expect(nearestSnap([x, ...snaps.filter(s => s !== x)], [1, 1])!.ref.k).toBe('g');
    expect(nearestSnap([x], [1, 1])!.ref.k).toBe('x');
  });

  test('snap density', () => {
    const geom: Geometry = { skeleton: sq(300, 300), repeat: [1, 1], strokes: [], erasures: [], roles: [] };
    const b = builtOf(geom);
    const thirds = (d: 2 | 3): boolean => snapsNear(recipeOf(geom, d), b, [100, 0], 20).some(s => s.ref.k === 'g' && Math.hypot(s.p[0] - 100, s.p[1]) < 1e-6);
    expect(thirds(3)).toBe(true);
    expect(thirds(2)).toBe(false);
  });

  test('gridOnly drops intersection snaps; a huge radius offers none', () => {
    const geom = withUser(starter('running-bond'));
    const b = builtOf(geom), r = recipeOf(geom);
    const c = copyCentre(b, 0, 0);
    expect(snapsNear(r, b, c, 400, { gridOnly: true }).every(s => s.ref.k === 'g')).toBe(true);
    expect(snapsNear(r, b, c, 1e6)).toEqual([]);
  });
});

describe('normalizeStroke', () => {
  test('a stroke already at home is unchanged; arcs shift all refs', () => {
    const r = recipeOf(withUser(starter('running-bond')));
    const s: Stroke = { id: 'a', kind: 'arc', c: g(0, 0, [1, 2], [1, 2]), r: g(0, 0, [1, 1], [1, 2]) };
    expect(normalizeStroke(r, s)).toBe(s);
    const far: Stroke = { id: 'a', kind: 'arc', c: g(5, -3, [1, 2], [1, 2]), r: g(5, -3, [1, 1], [1, 2]), from: { k: 'x', a: 'p', b: 'q', near: [5.5, -2.5] } };
    const n = normalizeStroke(r, far) as typeof far;
    expect(n.c).toEqual(g(0, 0, [1, 2], [1, 2]));
    expect(n.from).toEqual({ k: 'x', a: 'p', b: 'q', near: [0.5, 0.5] });
  });
});

describe('grid thinning by zoom', () => {
  const at = (snapDensity: 2 | 3 | 4 | 5 | 6) => ({ ...GREY_CUBE, snapDensity }); // 300 mm cell
  test('shownDensity: the density while its points are far enough apart, else its largest divisor that is, down to 1', () => {
    expect(shownDensity(at(6), 40)).toBe(6);  // 50 mm apart
    expect(shownDensity(at(6), 60)).toBe(3);  // 100 mm
    expect(shownDensity(at(6), 120)).toBe(2); // 150 mm
    expect(shownDensity(at(6), 200)).toBe(1);
    expect(shownDensity(at(5), 61)).toBe(1);  // 5 has no divisor between
  });
  test('snapsNear with minSpacingMm offers only the thinned grid, and every point it offers is in the full set', () => {
    const r = at(6);
    const b = { geometry: r.geometry, arrangement: buildArrangement(r.geometry), snaps: [], cellSymmetries: [], ms: 0 } as Built;
    const full = snapsNear(r, b, [150, 150], 400, { gridOnly: true });
    const thin = snapsNear(r, b, [150, 150], 400, { gridOnly: true, minSpacingMm: 60 });
    expect(thin.length).toBeLessThan(full.length);
    const key = (s: { p: Vec2 }) => `${s.p[0].toFixed(6)},${s.p[1].toFixed(6)}`;
    const all = new Set(full.map(key));
    expect(thin.every(s => all.has(key(s)))).toBe(true);
    expect(thin.some(s => Math.abs(s.p[0] - 100) < 1e-9 && Math.abs(s.p[1] - 200) < 1e-9)).toBe(true); // a ⅓ point inside the cell
    expect(thin.some(s => Math.abs(s.p[0] - 50) < 1e-9)).toBe(false); // no ⅙ column
  });
});
