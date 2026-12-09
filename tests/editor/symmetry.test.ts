import { describe, expect, test } from 'vitest';
import { DEFAULT_SURFACE } from '../../src/editor/surface';
import type { Built } from '../../src/editor/kernelClient';
import { blockedBySpace } from '../../src/editor/keys';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { snapsNear } from '../../src/editor/snaps';
import { mirrorOf, previewCopies, replicate, stabilizer } from '../../src/editor/symmetry';
import { cycleSym, initDraw, setTool } from '../../src/editor/tools/draw';
import { buildArrangement, fromLattice, intersectionSnapCandidates, resolveGridSnap, toLattice, type Curve, type Geometry, type Rat, type Stroke, type Symmetry, type Vec2 } from '../../src/kernel';
import { linePeriod, resolveStrokes } from '../../src/kernel/instantiate';
import { MAX_LINE_CROSSINGS, validateGeometry } from '../../src/kernel/validate';
import { g, hex, seg, tri, withStrokes } from '../kernel/helpers';
import { starters } from './starters';

/** What the worker sends: the bare skeleton's symmetries, the intersection snaps of F. */
function builtOf(geometry: Geometry): Built {
  const arrangement = buildArrangement(geometry);
  const { O, A, B } = arrangement.domain;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]], ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  const snaps = intersectionSnapCandidates(geometry, [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]);
  const cellSymmetries = buildArrangement({ skeleton: geometry.skeleton, repeat: [1, 1], strokes: [], erasures: [], roles: [] }).classified.symmetries;
  return { geometry, arrangement, snaps, cellSymmetries, ms: 0 };
}
const recipeOf = (geometry: Geometry, snapDensity: 2 | 3 | 4 | 5 | 6 = 2): Recipe => ({ version: 1, geometry, snapDensity, surface: DEFAULT_SURFACE });
const grey = (): Recipe => GREY_CUBE;
const R = (n: number, d: number): Rat => [n, d];
const stamped = (s: Stroke, seq = 1): Stroke => ({ ...s, id: `u${seq}`, seq });
const close = (a: Vec2, b: Vec2, eps = 1e-6): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps;
const ptsOf = (r: Recipe, s: Extract<Stroke, { kind: 'seg' }>): [Vec2, Vec2] => {
  const at = (x: typeof s.p): Vec2 => { if (x.k !== 'g') throw new Error('grid ref expected'); return resolveGridSnap(r.geometry.skeleton, x); };
  return [at(s.p), at(s.q)];
};
/** A seg modulo the period: each end in turn moved into the base unit, the smaller key of the two. */
const segKey = (r: Recipe, a: Vec2, b: Vec2): string => {
  const sk = r.geometry.skeleton, [N, M] = r.geometry.repeat;
  const key = (p: Vec2, q: Vec2): string => {
    const l = toLattice(sk, p);
    const d = fromLattice(sk, [Math.floor(l[0] / N + 1e-9) * N, Math.floor(l[1] / M + 1e-9) * M]);
    return [p, q].map(v => `${Math.round(v[0] - d[0]) + 0},${Math.round(v[1] - d[1]) + 0}`).join(' ');
  };
  const k1 = key(a, b), k2 = key(b, a);
  return k1 < k2 ? k1 : k2;
};
/** Seg strokes as a sorted list of keys modulo the period: comparable sets. */
const segSet = (r: Recipe, ss: Stroke[]): string[] => ss.map(s => {
  if (s.kind !== 'seg') throw new Error('seg expected');
  const [p, q] = ptsOf(r, s);
  return segKey(r, p, q);
}).sort();
const apply = (s: Symmetry, p: Vec2): Vec2 => [s.linear[0] * p[0] + s.linear[1] * p[1] + s.t[0], s.linear[2] * p[0] + s.linear[3] * p[1] + s.t[1]];

describe('stabilizer and mirror', () => {
  test('grey cube: all 8 symmetries fix the cell centre, identity first; the mirror is the vertical axis', () => {
    const b = builtOf(GREY_CUBE.geometry);
    const stab = stabilizer(b.cellSymmetries, grey(), [150, 150]);
    expect(stab).toHaveLength(8);
    expect(stab[0].linear).toEqual([1, 0, 0, 1]);
    for (const s of stab) expect(close(apply(s, [150, 150]), [150, 150])).toBe(true);
    const m = mirrorOf(stab)!;
    expect(m.linear.map(x => Math.round(x))).toEqual([-1, 0, 0, 1]);
    expect(close(apply(m, [0, 0]), [300, 0])).toBe(true);
  });
  test('no reflection: null', () => {
    const b = builtOf(GREY_CUBE.geometry);
    expect(mirrorOf(stabilizer(b.cellSymmetries, grey(), [150, 150]).filter(s => s.linear[0] * s.linear[3] - s.linear[1] * s.linear[2] > 0))).toBeNull();
  });
});

describe('replicate', () => {
  test('centre triangle: mirror on the grey cube, bottom-left corner to the top-edge midpoint → two mirror-image strokes', () => {
    const r = grey();
    const s = stamped(seg('', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 2), R(1, 1))));
    const out = replicate(r, builtOf(r.geometry), s, 'mirror');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(2);
    expect(out.strokes[0]).toEqual(s);
    expect(segSet(r, out.strokes)).toEqual(segSet(r, [s, seg('m', g(1, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 2), R(1, 1)))]));
    // one edit: the copy shares the original's seq, with its own id
    expect(out.strokes[1].seq).toBe(1);
    expect(out.strokes[1].id).not.toBe(s.id);
    expect(buildArrangement(withStrokes(r.geometry, out.strokes)).notices).toEqual([]);
  });

  test('full on a square: centre to the right-edge midpoint → 4 strokes (D4, duplicates dropped)', () => {
    const r = grey();
    const s = stamped(seg('', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(1, 1), R(1, 2))));
    const out = replicate(r, builtOf(r.geometry), s, 'full');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(4);
    expect(segSet(r, out.strokes)).toEqual(segSet(r, [
      s,
      seg('a', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(0, 1), R(1, 2))),
      seg('b', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(1, 2), R(1, 1))),
      seg('c', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(1, 2), R(0, 1))),
    ]));
    expect(new Set(out.strokes.map(x => x.id)).size).toBe(4);
  });

  test('rotate on a square: a chiral spoke gives its 4 rotations and no mirror images (C4, not D4)', () => {
    // Centre to a quarter point of the right edge: not on a mirror axis, so full gives 8 and rotate 4.
    const r = recipeOf(GREY_CUBE.geometry, 4);
    const s = stamped(seg('', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(1, 1), R(1, 4))));
    const rot = replicate(r, builtOf(r.geometry), s, 'rotate');
    expect(rot.skipped).toBe(0);
    expect(segSet(r, rot.strokes)).toEqual(segSet(r, [
      s,
      seg('a', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(3, 4), R(1, 1))),
      seg('b', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(0, 1), R(3, 4))),
      seg('c', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(1, 4), R(0, 1))),
    ]));
    expect(replicate(r, builtOf(r.geometry), s, 'full').strokes).toHaveLength(8);
  });

  test('rotate on a triangle lattice: a chiral stroke gets only the rotations of the stabiliser', () => {
    const geom = { ...GREY_CUBE.geometry, skeleton: tri(200) };
    const r = recipeOf(geom, 4);
    const s = stamped(seg('', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 4), R(0, 1))));
    const b = builtOf(geom);
    const rot = replicate(r, b, s, 'rotate').strokes.length, full = replicate(r, b, s, 'full').strokes.length;
    expect(rot).toBeGreaterThan(1);
    expect(full).toBe(2 * rot);
  });

  test('full on a square: copies that are period translates of each other are one stroke', () => {
    // Half the bottom edge: its D4 images are the four half-edges at each corner side, but the top
    // and right ones are the bottom and left ones one period on.
    const r = grey();
    const s = stamped(seg('', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 2), R(0, 1))));
    const out = replicate(r, builtOf(r.geometry), s, 'full');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(4);
  });

  test('lines: full on the bottom edge line gives it and the left edge line (top and right are their period copies)', () => {
    const r = grey();
    const s: Stroke = { id: 'u1', seq: 1, kind: 'line', p: g(0, 0, R(0, 1), R(0, 1)), q: g(1, 0, R(0, 1), R(0, 1)) };
    const out = replicate(r, builtOf(r.geometry), s, 'full');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(2);
    expect(out.strokes.every(x => x.kind === 'line' && !('dir' in x) && x.p.k === 'g' && x.q.k === 'g')).toBe(true);
    // a diagonal through the centre: its D4 images are itself and the other diagonal
    const d: Stroke = { id: 'u1', seq: 1, kind: 'line', p: g(0, 0, R(0, 1), R(0, 1)), q: g(1, 1, R(0, 1), R(0, 1)) };
    expect(replicate(r, builtOf(r.geometry), d, 'full').strokes).toHaveLength(2);
  });

  test('lines: a copy too fine for the kernel (over MAX_LINE_CROSSINGS) is skipped, and the recipe stays valid', () => {
    const r = recipeOf({ ...GREY_CUBE.geometry, repeat: [4, 1] }, 4);
    // 8 cells across, a quarter up: 9 crossings; its quarter-turn images cross far more than 128 times
    const s: Stroke = { id: 'u1', seq: 1, kind: 'line', p: g(0, 0, R(0, 1), R(0, 1)), q: g(8, 0, R(0, 1), R(1, 4)) };
    const out = replicate(r, builtOf(r.geometry), s, 'full');
    expect(out.skipped).toBeGreaterThan(0);
    for (const x of out.strokes) {
      if (x.kind !== 'line' || 'dir' in x || x.p.k !== 'g' || x.q.k !== 'g') throw new Error('grid line expected');
      expect(linePeriod(x.p, x.q, r.geometry.repeat)!.crossings).toBeLessThanOrEqual(MAX_LINE_CROSSINGS);
    }
    expect(() => validateGeometry({ ...r.geometry, strokes: out.strokes })).not.toThrow();
  });

  test('a circle about the cell centre is its own image', () => {
    const r = grey();
    const s: Stroke = { id: 'u1', seq: 1, kind: 'arc', c: g(0, 0, R(1, 2), R(1, 2)), r: g(0, 0, R(1, 1), R(1, 2)) };
    expect(replicate(r, builtOf(r.geometry), s, 'full')).toEqual({ strokes: [s], skipped: 0 });
  });

  test('full on hex: centre to a corner → 6 strokes', () => {
    const r = recipeOf({ ...GREY_CUBE.geometry, skeleton: hex(100) });
    const s = stamped(seg('', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 3), R(1, 3))));
    const out = replicate(r, builtOf(r.geometry), s, 'full');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(6);
    const ends = out.strokes.map(x => ptsOf(r, x as Extract<Stroke, { kind: 'seg' }>)[1]);
    const angles = ends.map(p => Math.round(Math.atan2(p[1], p[0]) * 180 / Math.PI)).map(a => (a + 360) % 360).sort((a, b) => a - b);
    expect(angles).toEqual([30, 90, 150, 210, 270, 330]);
  });

  test('full on a triangle: centroid to a corner → 3 strokes (D3)', () => {
    const r = recipeOf({ ...GREY_CUBE.geometry, skeleton: tri(300) });
    const s = stamped(seg('', g(0, 0, R(1, 3), R(1, 3)), g(0, 0, R(0, 1), R(0, 1))));
    const out = replicate(r, builtOf(r.geometry), s, 'full');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(3);
  });

  test('arcs: a mirror swaps from/to, and the copy builds as the mirror image', () => {
    const r = grey();
    // Quarter arc about the bottom-left corner, CCW from the bottom-edge midpoint to the left-edge midpoint.
    const bottom = g(0, 0, R(1, 2), R(0, 1)), left = g(0, 0, R(0, 1), R(1, 2));
    const s: Stroke = { id: 'u1', seq: 1, kind: 'arc', c: g(0, 0, R(0, 1), R(0, 1)), r: bottom, from: bottom, to: left };
    const out = replicate(r, builtOf(r.geometry), s, 'mirror');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(2);
    const copy = out.strokes[1];
    if (copy.kind !== 'arc' || !copy.from || !copy.to) throw new Error('arc with ends expected');
    const sk = r.geometry.skeleton;
    const at = (x: typeof copy.c): Vec2 => { if (x.k !== 'g') throw new Error('grid'); return resolveGridSnap(sk, x); };
    // About the mirror centre (300, 0), wherever normalising put it: from' is the image of `to`
    // (300, 150), to' the image of `from` (150, 0).
    const c0 = at(copy.c), rel = (v: Vec2): Vec2 => [v[0] - c0[0], v[1] - c0[1]];
    expect(segKey(r, c0, c0)).toBe(segKey(r, [300, 0], [300, 0]));
    expect(close(rel(at(copy.from)), [0, 150])).toBe(true);
    expect(close(rel(at(copy.to)), [-150, 0])).toBe(true);
    const { resolved } = resolveStrokes(withStrokes(r.geometry, out.strokes));
    const curveOf = (id: string): Extract<Curve, { kind: 'arc' }> => {
      const c = resolved.find(x => x.stroke === id)!.curves[0];
      if (c.kind !== 'arc') throw new Error('arc');
      return c;
    };
    const a = curveOf(s.id), m = curveOf(copy.id);
    expect(m.r * (m.t1 - m.t0)).toBeCloseTo(a.r * (a.t1 - a.t0), 9);
    const mid = (c: Extract<Curve, { kind: 'arc' }>): Vec2 => { const t = (c.t0 + c.t1) / 2; return [c.c[0] + c.r * Math.cos(t), c.c[1] + c.r * Math.sin(t)]; };
    const ma = mid(a), mm = mid(m); // reflected about the vertical through the centres
    expect(close([mm[0] - m.c[0], mm[1] - m.c[1]], [-(ma[0] - a.c[0]), ma[1] - a.c[1]], 1e-6)).toBe(true);
  });

  test('missing snaps: a mirrored endpoint that is no snap at density 2 skips that copy', () => {
    const r = grey(); // density 2
    // From a third of the bottom edge (100, 0): its mirror (200, 0) is not a density-2 snap.
    const s = stamped(seg('', g(0, 0, R(1, 3), R(0, 1)), g(0, 0, R(1, 2), R(1, 1))));
    const out = replicate(r, builtOf(r.geometry), s, 'mirror');
    expect(out.skipped).toBe(1);
    expect(out.strokes).toEqual([s]);
  });

  test('an x-snap image is found among the built snaps, in the right copy', () => {
    // Two strokes crossing at (75, 150) and their mirrors crossing at (225, 150): the image of one
    // x-snap is the other.
    const base = withStrokes(GREY_CUBE.geometry, [
      seg('d', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 2), R(1, 1))),
      seg('e', g(1, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 2), R(1, 1))),
      seg('h', g(0, 0, R(0, 1), R(1, 2)), g(0, 0, R(1, 1), R(1, 2))),
    ]);
    const r = recipeOf(base);
    const b = builtOf(base);
    // As the hover offers it: F does not start at the origin, so this is a period copy of a built snap.
    const x = snapsNear(r, b, [75, 150], 1e-3).find(sp => sp.ref.k === 'x');
    expect(x).toBeDefined();
    const s = stamped(seg('', x!.ref, g(0, 0, R(0, 1), R(0, 1))), 5);
    const out = replicate(r, b, s, 'mirror');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(2);
    const copy = out.strokes[1];
    if (copy.kind !== 'seg') throw new Error('seg');
    const ends = [copy.p, copy.q];
    expect(ends.some(e => e.k === 'x')).toBe(true);
    const { resolved, notices } = resolveStrokes(withStrokes(base, out.strokes));
    expect(notices).toEqual([]);
    const c = resolved.find(q => q.stroke === copy.id)!.curves[0];
    if (c.kind !== 'seg') throw new Error('seg');
    expect(segKey(r, c.a, c.b)).toBe(segKey(r, [225, 150], [300, 0]));
  });

  test('running bond: mirror uses the brick\'s own vertical axis and builds without notices', () => {
    const geom = starters.find(x => x.name === 'running-bond.json')!.geometry;
    const r = recipeOf(geom);
    const b = builtOf(geom);
    // Brick (0,0) spans x 0..600, y 0..300 (lattice u + v/2 for the drop): its centre is (300, 150).
    // From the brick's bottom-left corner to its centre.
    const s = stamped(seg('', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 4), R(1, 2))));
    const [p0, q0] = ptsOf(r, s as Extract<Stroke, { kind: 'seg' }>);
    expect(close(p0, [0, 0]) && close(q0, [300, 150])).toBe(true);
    const out = replicate(r, b, s, 'mirror');
    expect(out.skipped).toBe(0);
    expect(out.strokes).toHaveLength(2);
    const [p, q] = ptsOf(r, out.strokes[1] as Extract<Stroke, { kind: 'seg' }>);
    expect(segKey(r, p, q)).toBe(segKey(r, [600, 0], [300, 150]));
    const m = mirrorOf(stabilizer(b.cellSymmetries, r, [300, 150]))!;
    expect(m.linear.map(x => Math.round(x))).toEqual([-1, 0, 0, 1]);
    expect(close(apply(m, [0, 0]), [600, 0])).toBe(true);
    expect(buildArrangement(withStrokes(geom, out.strokes)).notices).toEqual([]);
  });

  test('copies are normalised: every first point lies in the base repeat unit', () => {
    const r = grey();
    const s = stamped(seg('', g(0, 0, R(1, 2), R(1, 2)), g(0, 0, R(1, 1), R(1, 2))));
    const out = replicate(r, builtOf(r.geometry), s, 'full');
    for (const x of out.strokes) {
      if (x.kind !== 'seg' || x.p.k !== 'g') throw new Error('grid seg');
      const u = x.p.i + x.p.u[0] / x.p.u[1], v = x.p.j + x.p.v[0] / x.p.v[1];
      expect(u >= 0 && u < 1 && v >= 0 && v < 1).toBe(true);
    }
  });

  test('ids avoid strokes already in the recipe', () => {
    const geom = withStrokes(GREY_CUBE.geometry, [{ ...seg('u1.2', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 1), R(1, 1))), seq: 0 }]);
    const r = recipeOf(geom);
    const s = stamped(seg('', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 2), R(1, 1))));
    const out = replicate(r, builtOf(geom), s, 'mirror');
    expect(out.strokes).toHaveLength(2);
    expect(out.strokes[1].id).not.toBe('u1.2');
    expect(out.strokes[1].id).not.toBe('u1');
  });

  test('a guide stays a guide', () => {
    const r = grey();
    const s = { ...stamped(seg('', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 2), R(1, 1)))), guide: true };
    const out = replicate(r, builtOf(r.geometry), s, 'mirror');
    expect(out.strokes[1].guide).toBe(true);
  });
});

describe('preview', () => {
  test('previewCopies draws the copies replicate would commit, at the stroke\'s own position on screen', () => {
    const r = grey();
    const s = stamped(seg('', g(0, 0, R(0, 1), R(0, 1)), g(0, 0, R(1, 2), R(1, 1))));
    // The user drew it one period to the right: (300,0)→(450,300); the copy shows at (600,0)→(450,300).
    const curves = previewCopies(r, builtOf(r.geometry), s, 'mirror', [300, 0]);
    expect(curves).toHaveLength(1);
    const c = curves[0];
    if (c.kind !== 'seg') throw new Error('seg');
    const set = [c.a, c.b].map(v => `${Math.round(v[0])},${Math.round(v[1])}`).sort();
    expect(set).toEqual(['450,300', '600,0']);
  });
  test('a skipped copy is not drawn', () => {
    const r = grey();
    const s = stamped(seg('', g(0, 0, R(1, 3), R(0, 1)), g(0, 0, R(1, 2), R(1, 1))));
    expect(previewCopies(r, builtOf(r.geometry), s, 'mirror', [100, 0])).toEqual([]);
  });
});

describe('mode', () => {
  test('M cycles none → mirror → rotate → full → none; the mode survives a tool switch', () => {
    const s0 = initDraw('segment');
    expect(s0.sym).toBe('none');
    const s1 = cycleSym(s0), s2 = cycleSym(s1), s3 = cycleSym(s2), s4 = cycleSym(s3);
    expect([s1.sym, s2.sym, s3.sym, s4.sym]).toEqual(['mirror', 'rotate', 'full', 'none']);
    expect(setTool(s1, 'arc').sym).toBe('mirror');
    expect(setTool(s2, 'erase').sym).toBe('rotate');
  });
  test('M is blocked while Space is held', () => {
    expect(blockedBySpace({ kind: 'symmetry' })).toBe(true);
  });
});
