// Spec §6.1 ("Stable identity for assignments") and §12.5: assignments follow splits. A role covers
// the span its edge had when the role was assigned (its stroke cut only against strokes with a
// lower seq), so both halves keep it when a later stroke cuts the edge. A face ref names the face
// that held its point at its seq: a split face's children all inherit, a merge keeps the larger
// face's owner.

import { describe, expect, test } from 'vitest';
import { buildArrangement, fromLattice, GeometryError, locateFace, resolveFaceRefs } from '../../src/kernel/index';
import type { Arrangement, Curve, EdgeRole, FaceRef, Geometry, Rat, Stroke } from '../../src/kernel/index';
import { resolveStrokes } from '../../src/kernel/instantiate';
import { g, greyCube, withStrokes } from './helpers';

const stamp = (seq?: number): { seq?: number } => (seq === undefined ? {} : { seq });

/** Vertical segment at x = 150 from y = 225 to 375: crosses sk.h's translate y = 300 at u = ½. */
const crossH = (seq?: number): Stroke => ({ id: 'c', kind: 'seg', p: g(0, 0, [1, 2], [3, 4]), q: g(0, 1, [1, 2], [1, 4]), ...stamp(seq) });

/** Grey cube with crossH and the given roles on sk.h.0.0 (near in lattice u along y = 0). */
function roleGeom(strokeSeq: number | undefined, roles: { u: number; role: EdgeRole; seq?: number }[]): Geometry {
  return {
    ...withStrokes(greyCube(), [crossH(strokeSeq)]),
    roles: roles.map(r => ({ at: { stroke: 'sk.h.0.0', near: [r.u, 0], ...stamp(r.seq) }, role: r.role })),
  };
}

/** Roles of sk.h.0.0's torus edges as [left half (x mod 300 in 0..150), right half]. */
function halves(arr: Arrangement): [EdgeRole, EdgeRole] {
  const es = arr.torus.edges.filter(e => e.strokes.includes('sk.h.0.0'));
  expect(es).toHaveLength(2);
  const x = (e: (typeof es)[number]): number => ((e.midpoint[0] % 300) + 300) % 300;
  const [l, r] = [...es].sort((a, b) => x(a) - x(b));
  expect(x(l)).toBeLessThan(150);
  expect(x(r)).toBeGreaterThan(150);
  return [arr.classified.edgeRoles[l.id], arr.classified.edgeRoles[r.id]];
}

/** The torus edge with a planar piece passing through p (mm, any period copy). */
function locateEdge(arr: Arrangement, p: [number, number]): number {
  const { A, B } = arr.domain;
  const hit = arr.torus.edges.filter(e => e.pieces.some(pc => {
    const c = arr.planar.edges[pc.edge].curve;
    if (c.kind !== 'seg') return false;
    for (let m = -2; m <= 2; m++) for (let n = -2; n <= 2; n++) {
      const q: [number, number] = [p[0] + m * A[0] + n * B[0], p[1] + m * A[1] + n * B[1]];
      const d = [c.b[0] - c.a[0], c.b[1] - c.a[1]], w = [q[0] - c.a[0], q[1] - c.a[1]];
      const t = (w[0] * d[0] + w[1] * d[1]) / (d[0] * d[0] + d[1] * d[1]);
      if (t > 0 && t < 1 && Math.abs(w[0] * d[1] - w[1] * d[0]) / Math.hypot(d[0], d[1]) < 1e-6) return true;
    }
    return false;
  }));
  expect(hit).toHaveLength(1);
  return hit[0].id;
}

describe('roles follow splits', () => {
  test('a role survives a later cut', () => {
    const arr = buildArrangement(roleGeom(2, [{ u: 0.25, role: 'inlay', seq: 1 }]));
    expect(halves(arr)).toEqual(['inlay', 'inlay']);
    expect(arr.notices).toEqual([]);
  });

  test('a role without seq keeps today\'s behaviour', () => {
    for (const strokeSeq of [2, undefined]) {
      const arr = buildArrangement(roleGeom(strokeSeq, [{ u: 0.25, role: 'inlay' }]));
      expect(halves(arr)).toEqual(['inlay', 'joint']);
      expect(arr.notices).toEqual([]);
    }
    // A role stamped after the cut sees the cut, like an unstamped one.
    expect(halves(buildArrangement(roleGeom(2, [{ u: 0.25, role: 'inlay', seq: 3 }])))).toEqual(['inlay', 'joint']);
  });

  test('later roles override earlier ones', () => {
    // Same span (both before the cut): the later groove wins everywhere.
    expect(halves(buildArrangement(roleGeom(2, [{ u: 0.25, role: 'inlay', seq: 1 }, { u: 0.75, role: 'groove', seq: 1 }])))).toEqual(['groove', 'groove']);
    // A later role on one half overrides only that half.
    expect(halves(buildArrangement(roleGeom(2, [{ u: 0.25, role: 'inlay', seq: 1 }, { u: 0.75, role: 'groove', seq: 3 }])))).toEqual(['inlay', 'groove']);
    // Array order decides, not seq.
    expect(halves(buildArrangement(roleGeom(2, [{ u: 0.75, role: 'groove', seq: 3 }, { u: 0.25, role: 'inlay', seq: 1 }])))).toEqual(['inlay', 'inlay']);
  });

  test('a periodic line lying on the edge does not cut its span at its representation seam', () => {
    // s1 is the line x = 300 (period 600), drawn from y = 225: its one-period curve ends there, but
    // the line does not. The role's span on sk.v.1.0 is still the whole joint between y = 0 and 300.
    const geom: Geometry = {
      ...withStrokes({ ...greyCube(), repeat: [2, 2] }, [{ id: 's1', kind: 'line', p: g(1, 0, [0, 1], [3, 4]), q: g(1, 1, [0, 1], [3, 4]) }]),
      roles: [{ at: { stroke: 'sk.v.1.0', near: [1, 0.9] }, role: 'inlay' }],
    };
    const arr = buildArrangement(geom);
    expect(arr.notices).toEqual([]);
    const e = arr.torus.edges[locateEdge(arr, [300, 270])];
    expect(arr.classified.edgeRoles[e.id]).toBe('inlay');
    expect(arr.classified.edgeRoles.filter(r => r === 'inlay')).toHaveLength(1);
  });

  /** Grey cube with S: y = 150 across the cell (seq 1), plus the given strokes, erasures and roles. */
  const acrossS: Stroke = { id: 'S', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 1], [1, 2]), seq: 1 };
  /** Vertical segment at x = u·300 from y = 75 to 225, crossing S. */
  const crossS = (id: string, u: Rat, seq: number): Stroke => ({ id, kind: 'seg', p: g(0, 0, u, [1, 4]), q: g(0, 0, u, [3, 4]), seq });
  const rolesOfS = (arr: Arrangement): EdgeRole[] => arr.torus.edges.filter(e => e.strokes.includes('S')).map(e => arr.classified.edgeRoles[e.id]);

  test('a later erasure of the middle of a role\'s span leaves both outer parts with the role', () => {
    const arr = buildArrangement({
      ...withStrokes(greyCube(), [acrossS, crossS('X', [2, 5], 4), crossS('Y', [3, 5], 5)]),
      erasures: [{ stroke: 'S', near: [0.5, 0.5], seq: 6 }],
      roles: [{ at: { stroke: 'S', near: [0.2, 0.5], seq: 3 }, role: 'inlay' }],
    });
    expect(arr.notices).toEqual([]);
    expect(arr.torus.edges.filter(e => e.strokes.includes('S')).reduce((s, e) => s + e.lengthMm, 0)).toBeCloseTo(240, 6);
    expect(rolesOfS(arr)).toEqual(['inlay', 'inlay']);
  });

  test('a role whose whole span is erased later is a notice and does not move to a neighbouring span', () => {
    const arr = buildArrangement({
      ...withStrokes(greyCube(), [acrossS, crossS('X', [1, 2], 2)]),
      erasures: [{ stroke: 'S', near: [0.25, 0.5], seq: 4 }],
      roles: [{ at: { stroke: 'S', near: [0.3, 0.5], seq: 3 }, role: 'inlay' }],
    });
    expect(arr.notices).toEqual(['role 0: no edge near [0.3, 0.5] on S']);
    expect(arr.classified.edgeRoles.every(r => r === 'joint')).toBe(true);
  });

  test('a role on a guide or far from its stroke is a notice', () => {
    const guide: Stroke = { id: 'gd', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 1], [1, 2]), guide: true, seq: 1 };
    const arr = buildArrangement({ ...withStrokes(greyCube(), [guide]), roles: [{ at: { stroke: 'gd', near: [0.5, 0.5], seq: 2 }, role: 'groove' }, { at: { stroke: 'sk.v.0.0', near: [0.5, 0.5], seq: 2 }, role: 'groove' }] });
    expect(arr.notices).toEqual(['role 0: no edge near [0.5, 0.5] on gd', 'role 1: no edge near [0.5, 0.5] on sk.v.0.0']);
    expect(arr.classified.edgeRoles.every(r => r === 'joint')).toBe(true);
  });
});

describe('erasure spans cut only at real ends', () => {
  const strokesAt = (arr: Arrangement, p: [number, number]): string[] => [...arr.torus.edges[locateEdge(arr, p)].strokes].sort();

  test('a closed line on the erased stroke\'s carrier does not cut it at its representation seam', () => {
    // s1 = the line x = 300 drawn from y = 225 (as above). Erasing sk.v.1.0 near y = 270 removes the
    // whole joint between y = 0 and 300, not just y = 225..300; s1 still covers it.
    const arr = buildArrangement({
      ...withStrokes({ ...greyCube(), repeat: [2, 2] }, [{ id: 's1', kind: 'line', p: g(1, 0, [0, 1], [3, 4]), q: g(1, 1, [0, 1], [3, 4]) }]),
      erasures: [{ stroke: 'sk.v.1.0', near: [1, 0.9] }],
    });
    expect(arr.notices).toEqual([]);
    expect(strokesAt(arr, [300, 100])).toEqual(['s1']);
    expect(strokesAt(arr, [300, 270])).toEqual(['s1']);
  });

  test('an open stroke across a closed stroke\'s seam cuts it only at its own ends', () => {
    // L is the periodic line x = 150 drawn from y = 150, so its one-period curve has its seam at
    // y = 150, away from its crossing with sk.h at y = 0. R runs along L from y = 100 to 200, across
    // the seam. Erasing L near y = 120 removes y = 100..200 (R's ends), not 100..150.
    // (L and R chain into one torus edge, so this reads L's resolved curves.)
    const { resolved, notices } = resolveStrokes({
      ...withStrokes(greyCube(), [
        { id: 'L', kind: 'line', p: g(0, 0, [1, 2], [1, 2]), q: g(0, 1, [1, 2], [1, 2]) },
        { id: 'R', kind: 'seg', p: g(0, 0, [1, 2], [1, 3]), q: g(0, 0, [1, 2], [2, 3]) },
      ]),
      erasures: [{ stroke: 'L', near: [0.5, 0.4] }],
    });
    expect(notices).toEqual([]);
    const L = resolved.find(r => r.stroke === 'L')!.curves;
    expect(L).toHaveLength(1);
    const c = L[0] as Extract<Curve, { kind: 'seg' }>;
    expect([c.a[0], c.a[1], c.b[0], c.b[1]].map(x => Math.round(x * 1e6) / 1e6)).toEqual([150, 200, 150, 400]);
  });
});

/** Owner of the current face holding lattice point p. */
const ownerAt = (geom: Geometry, arr: Arrangement, owner: number[], p: [number, number]): number => owner[locateFace(arr, fromLattice(geom.skeleton, p))];

describe('face refs', () => {
  test('face ref: a split face\'s children all inherit', () => {
    const geom = withStrokes(greyCube(), [{ id: 's', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 1], [1, 2]), seq: 2 }]);
    const arr = buildArrangement(geom);
    expect(arr.torus.faces).toHaveLength(2);
    const r = resolveFaceRefs(geom, arr, [{ near: [0.5, 0.5], seq: 1 }]);
    expect(r.owner).toEqual([0, 0]);
    expect(r.notices).toEqual([]);
  });

  /** Cell split at u by a seq-1 stroke, the split erased at seq 4; refs in the left and right parts. */
  function merged(u: Rat, left: number, right: number): { owner: number[]; notices: string[]; faces: number } {
    const x = u[0] / u[1];
    const geom: Geometry = {
      ...withStrokes(greyCube(), [{ id: 's', kind: 'seg', p: g(0, 0, u, [0, 1]), q: g(0, 0, u, [1, 1]), seq: 1 }]),
      erasures: [{ stroke: 's', near: [x, 0.5], seq: 4 }],
    };
    const arr = buildArrangement(geom);
    const refs: FaceRef[] = [{ near: [x / 2, 0.5], seq: left }, { near: [(1 + x) / 2, 0.5], seq: right }];
    return { ...resolveFaceRefs(geom, arr, refs), faces: arr.torus.faces.length };
  }

  test('face ref: a merge keeps the larger face\'s owner', () => {
    const r = merged([1, 3], 2, 3); // A (seq 2) in the ⅓ part, B (seq 3) in the ⅔ part
    expect(r.faces).toBe(1);
    expect(r.owner).toEqual([1]);
    expect(r.notices).toEqual(['face ref 0: owns no face']); // A lost the merge: dropped, not silently
    expect(merged([1, 3], 3, 2).owner).toEqual([1]); // area beats seq
    // Equal halves: the higher seq wins.
    expect(merged([1, 2], 2, 3).owner).toEqual([1]);
    expect(merged([1, 2], 3, 2).owner).toEqual([0]);
  });

  /** Grey cube split at u = ⅓ by a stroke with the given seq. */
  const splitThird = (seq: number): Stroke => ({ id: 's', kind: 'seg', p: g(0, 0, [1, 3], [0, 1]), q: g(0, 0, [1, 3], [1, 1]), seq });

  test('face ref: a later ref on a split child paints over the parent\'s inheritance there', () => {
    const geom = withStrokes(greyCube(), [splitThird(2)]);
    const arr = buildArrangement(geom);
    expect(arr.torus.faces).toHaveLength(2);
    const r = resolveFaceRefs(geom, arr, [{ near: [0.5, 0.5], seq: 1 }, { near: [2 / 3, 0.5], seq: 3 }]);
    expect(ownerAt(geom, arr, r.owner, [1 / 6, 0.5])).toBe(0);
    expect(ownerAt(geom, arr, r.owner, [2 / 3, 0.5])).toBe(1);
    expect(r.notices).toEqual([]);
  });

  test('face ref: a ref on a merged face paints over the refs that merged into it', () => {
    const geom: Geometry = { ...withStrokes(greyCube(), [splitThird(1)]), erasures: [{ stroke: 's', near: [1 / 3, 0.5], seq: 4 }] };
    const arr = buildArrangement(geom);
    expect(arr.torus.faces).toHaveLength(1);
    const r = resolveFaceRefs(geom, arr, [{ near: [1 / 6, 0.5], seq: 2 }, { near: [2 / 3, 0.5], seq: 3 }, { near: [0.5, 0.5], seq: 5 }]);
    expect(r.owner).toEqual([2]);
    expect(r.notices).toEqual(['face ref 0: owns no face', 'face ref 1: owns no face']);
  });

  test('face ref: an unrelated edit changes nothing', () => {
    const before: Geometry = { ...greyCube(), repeat: [2, 1] };
    const after = withStrokes(before, [{ id: 's', kind: 'seg', p: g(1, 0, [0, 1], [1, 2]), q: g(1, 0, [1, 1], [1, 2]), seq: 2 }]);
    const refs: FaceRef[] = [{ near: [0.5, 0.5], seq: 1 }];
    for (const geom of [before, after]) {
      const arr = buildArrangement(geom);
      const r = resolveFaceRefs(geom, arr, refs);
      expect(ownerAt(geom, arr, r.owner, [0.5, 0.5])).toBe(0);
      expect(r.owner.filter(o => o === 0)).toHaveLength(1);
      expect(r.owner.filter(o => o !== 0).every(o => o === -1)).toBe(true);
      expect(r.notices).toEqual([]);
    }
    expect(buildArrangement(after).torus.faces).toHaveLength(3);
  });

  test('face ref on an edge is a notice', () => {
    const geom = greyCube();
    const arr = buildArrangement(geom);
    const r = resolveFaceRefs(geom, arr, [{ near: [0.5, 0], seq: 1 }]);
    expect(r.owner).toEqual([-1]);
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0]).toMatch(/^face ref 0:/);
    const r2 = resolveFaceRefs(geom, arr, [{ near: [0.5, 0.5] }, { near: [0, 0.5], seq: 1 }]);
    expect(r2.owner).toEqual([0]);
    expect(r2.notices).toHaveLength(1);
    expect(r2.notices[0]).toMatch(/^face ref 1:/);
  });

  test('a face ref without seq owns the face it is in now', () => {
    const geom = withStrokes(greyCube(), [{ id: 's', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 1], [1, 2]), seq: 2 }]);
    const arr = buildArrangement(geom);
    const r = resolveFaceRefs(geom, arr, [{ near: [0.5, 0.25] }]);
    expect(ownerAt(geom, arr, r.owner, [0.5, 0.25])).toBe(0);
    expect(ownerAt(geom, arr, r.owner, [0.5, 0.75])).toBe(-1);
  });

  test('malformed face refs throw recipe-invalid', () => {
    const geom = greyCube();
    const arr = buildArrangement(geom);
    for (const refs of [null, [{}], [{ near: [0.5] }], [{ near: [0.5, 65] }], [{ near: [0.5, 0.5], seq: -1 }], [{ near: [0.5, 0.5], seq: 1.5 }]]) {
      let err: unknown;
      try { resolveFaceRefs(geom, arr, refs as unknown as FaceRef[]); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(GeometryError);
      expect((err as GeometryError).code).toBe('recipe-invalid');
    }
  });
});
