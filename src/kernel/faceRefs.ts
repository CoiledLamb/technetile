// Face refs: which torus face each face assignment (material, colour) owns now (spec §6.1 "Stable
// identity for assignments", §12.5).
//
// Conventions
// - A face ref is a point `near` (lattice coords) picked at edit `seq` s. It names the face that held
//   the point in the *old* arrangement: the normalised recipe as it stood at s, i.e. its strokes and
//   erasures with seq < s. Roles never change faces, so the old recipe leaves them out. A ref
//   without seq comes after everything in the recipe (1 + its largest seq), so its old arrangement
//   is the current one.
// - Old arrangements are built through the public pipeline, once per distinct old recipe: refs whose
//   seqs have no stroke or erasure between them share one build, and an old recipe that is the whole
//   recipe reuses the current arrangement.
// - Faces follow later edits. A current face f is claimed by ref k when f's interior point lies in
//   k's old face (a split face's children all inherit), or when the old face's interior point lies
//   in f (a merge keeps the assignment).
// - A face claimed by several refs goes to the ref whose old face is largest (areas within
//   AREA_TOL × tolMm·minCellMm are equal), then to the higher seq, then to the later index.
// - A ref whose point lies on an old real edge or vertex (within EDGE_TOL × tolMm, any period copy),
//   whose old recipe does not build, or that claims no face owns nothing and is a notice naming its
//   index.

import { bbox, closestParam, translate } from './curves';
import { GeometryError } from './errors';
import type { Arrangement } from './index';
import { translatesNear } from './instantiate';
import { fromLattice } from './lattice';
import { locateFace } from './torus';
import type { FaceRef, Geometry, Vec2 } from './types';

const AREA_TOL = 4; // × tolMm·minCellMm (mm²): old faces whose areas differ by less are equally large
const EDGE_TOL = 4; // × tolMm: a ref point this close to a real edge (any period copy) lies on it

const locate = (a: Arrangement, p: Vec2): number => locateFace(a.domain, a.planar, a.torus, p);

/** p (mm) within EDGE_TOL × tolMm of a real edge of a, in any period copy. locateFace alone can't tell: on an edge it may return a touching face. */
function onEdge(a: Arrangement, p: Vec2): boolean {
  const d = EDGE_TOL * a.domain.tolMm;
  const box: [Vec2, Vec2] = [[p[0] - d, p[1] - d], [p[0] + d, p[1] + d]];
  return a.planar.edges.some(e => e.virtual === false && translatesNear(bbox(e.curve), box, a.domain)
    .some(([m, n]) => closestParam(translate(e.curve, [m * a.domain.A[0] + n * a.domain.B[0], m * a.domain.A[1] + n * a.domain.B[1]]), p).dist <= d));
}

/**
 * owner[f] = index of the ref owning current torus face f, or −1. `n` is the normalised recipe
 * (every seq explicit) that `arr` was built from; `build` is the public pipeline (buildArrangement).
 */
export function faceRefOwners(n: Geometry, arr: Arrangement, refs: FaceRef[], build: (g: Geometry) => Arrangement): { owner: number[]; notices: string[] } {
  const notices: string[] = [];
  const seqOf = (x: { seq?: number }): number => x.seq ?? 0; // n is normalised: always present
  const after = 1 + [...n.strokes.map(seqOf), ...n.erasures.map(seqOf), ...n.roles.map(r => seqOf(r.at))].reduce((m, s) => Math.max(m, s), 0);
  const faceSeqs = [...n.strokes.map(seqOf), ...n.erasures.map(seqOf)];

  // Old arrangements keyed by how many strokes and erasures they keep (the filter is monotone in s).
  interface Old { arr: Arrangement; oldOf: number[] } // oldOf[f]: old face holding current face f's interior point
  const olds = new Map<number, Old | null>();
  const oldAt = (s: number): Old | null => {
    const key = faceSeqs.filter(x => x < s).length;
    if (!olds.has(key)) {
      let a: Arrangement | null = arr;
      if (key < faceSeqs.length) {
        try {
          a = build({ ...n, strokes: n.strokes.filter(x => seqOf(x) < s), erasures: n.erasures.filter(x => seqOf(x) < s), roles: [] });
        } catch (e) {
          if (!(e instanceof GeometryError)) throw e;
          a = null;
        }
      }
      olds.set(key, a && { arr: a, oldOf: a === arr ? arr.torus.faces.map(f => f.id) : arr.torus.faces.map(f => locate(a!, f.interiorPoint)) });
    }
    return olds.get(key)!;
  };

  const tol = AREA_TOL * arr.domain.tolMm * arr.domain.minCellMm;
  const best: ({ k: number; area: number; seq: number } | undefined)[] = arr.torus.faces.map(() => undefined);
  refs.forEach((ref, k) => {
    const miss = `face ref ${k}: no face at [${ref.near[0]}, ${ref.near[1]}]`;
    const s = ref.seq ?? after;
    const old = oldAt(s);
    const p = fromLattice(n.skeleton, ref.near);
    const F = old && !onEdge(old.arr, p) ? locate(old.arr, p) : -1;
    if (!old || F < 0) { notices.push(miss); return; }
    const claimed = new Set<number>();
    old.oldOf.forEach((o, f) => { if (o === F) claimed.add(f); });
    const merged = old.arr === arr ? F : locate(arr, old.arr.torus.faces[F].interiorPoint);
    if (merged >= 0) claimed.add(merged);
    if (claimed.size === 0) { notices.push(miss); return; }
    const area = old.arr.torus.faces[F].areaMm2;
    for (const f of claimed) {
      const b = best[f];
      // refs run in index order, so on equal area and seq the later index wins.
      if (!b || area > b.area + tol || (area >= b.area - tol && s >= b.seq)) best[f] = { k, area, seq: s };
    }
  });
  return { owner: best.map(b => (b ? b.k : -1)), notices };
}
