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
// - Among the refs claiming a face, one whose old face overlaps a later ref's old face (either's
//   interior point lies in the other's old face) was painted over and drops out; "later" = higher
//   seq, then later index. The rest have disjoint old faces (a merge): the largest old face wins
//   (areas within AREA_TOL × tolMm·minCellMm are equal), then the later ref.
// - A ref whose point lies on an old real edge or vertex (within EDGE_TOL × tolMm, any period copy)
//   or whose old recipe does not build is a notice `face ref k: no face at …`; any other ref that
//   ends up owning no face (painted over, or lost every merge) is a notice `face ref k: owns no
//   face`. Spec §6.1: dropped assignments are never silent.

import { GeometryError } from './errors';
import type { Arrangement } from './index';
import { nearCurve } from './instantiate';
import { fromLattice } from './lattice';
import { locateFace } from './torus';
import type { FaceRef, Geometry, Vec2 } from './types';

const AREA_TOL = 4; // × tolMm·minCellMm (mm²): old faces whose areas differ by less are equally large
const EDGE_TOL = 4; // × tolMm: a ref point this close to a real edge (any period copy) lies on it

const locate = (a: Arrangement, p: Vec2): number => locateFace(a.domain, a.planar, a.torus, p);

/** p (mm) within EDGE_TOL × tolMm of a real edge of a, in any period copy. locateFace alone can't tell: on an edge it may return a touching face. */
function onEdge(a: Arrangement, p: Vec2): boolean {
  const d = EDGE_TOL * a.domain.tolMm;
  return a.planar.edges.some(e => e.virtual === false && nearCurve(e.curve, p, d, a.domain));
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

  // Each resolved ref's old face, and the current faces it claims.
  interface Cand { k: number; seq: number; old: Arrangement; F: number; area: number; inner: Vec2 }
  const claims: Cand[][] = arr.torus.faces.map(() => []);
  const unresolved = new Set<number>();
  refs.forEach((ref, k) => {
    const s = ref.seq ?? after;
    const old = oldAt(s);
    const p = fromLattice(n.skeleton, ref.near);
    const F = old && !onEdge(old.arr, p) ? locate(old.arr, p) : -1;
    if (!old || F < 0) { notices.push(`face ref ${k}: no face at [${ref.near[0]}, ${ref.near[1]}]`); unresolved.add(k); return; }
    const face = old.arr.torus.faces[F];
    const c: Cand = { k, seq: s, old: old.arr, F, area: face.areaMm2, inner: face.interiorPoint };
    const claimed = new Set<number>();
    old.oldOf.forEach((o, f) => { if (o === F) claimed.add(f); });
    const merged = old.arr === arr ? F : locate(arr, face.interiorPoint);
    if (merged >= 0) claimed.add(merged);
    for (const f of claimed) claims[f].push(c);
  });

  // Per face: a candidate whose old face overlaps a later candidate's old face was painted over;
  // the survivors' old faces are disjoint (a merge), and the largest wins.
  const tol = AREA_TOL * arr.domain.tolMm * arr.domain.minCellMm;
  const later = (x: Cand, y: Cand): boolean => y.seq > x.seq || (y.seq === x.seq && y.k > x.k);
  const overlaps = (x: Cand, y: Cand): boolean => locate(y.old, x.inner) === y.F || locate(x.old, y.inner) === x.F;
  const owner = claims.map(cs => {
    const alive = cs.filter(x => !cs.some(y => y !== x && later(x, y) && overlaps(x, y)));
    let best: Cand | undefined;
    for (const c of alive) {
      if (!best || c.area > best.area + tol || (c.area >= best.area - tol && !later(c, best))) best = c;
    }
    return best ? best.k : -1;
  });
  const owns = new Set(owner);
  refs.forEach((_, k) => { if (!owns.has(k) && !unresolved.has(k)) notices.push(`face ref ${k}: owns no face`); });
  return { owner, notices };
}
