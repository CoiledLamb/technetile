// Per-stroke symmetry (spec §5.4): a new stroke and its images under the skeleton symmetries that
// fix the centre of the lattice cell it starts in. Each image point snaps to a grid snap (exact
// rationals) or an intersection snap from the cached build; a copy with any point unsnapped is
// skipped. Pure ES2022, no worker round trip: only cached data (built.snaps, built.cellSymmetries).

import {
  fromLattice, periodVectors, resolveGridSnap, toLattice,
  type Curve, type Skeleton, type SnapRef, type Stroke, type Symmetry, type Vec2,
} from '../kernel/index';
import { dirPeriod, linePeriod } from '../kernel/instantiate';
import { MAX_LINE_CROSSINGS } from '../kernel/validate';
import type { Built } from './kernelClient';
import { nextSeq, type Recipe } from './recipe';
import { nearestSnap, normalizeStroke, snapsNear } from './snaps';

export type CopyMode = 'mirror' | 'rotate' | 'full';

const TAU = 2 * Math.PI;
const LAT_EPS = 1e-6;    // lattice units: a symmetry fixes the centre up to a lattice vector within this
const FLOOR_EPS = 1e-9;  // a point on a cell boundary counts in the cell above/right (as normalizeStroke)
const NUDGE = 1e-6;      // lattice units: the first point moves this far toward the stroke's next point
const ANGLE_EPS = 1e-9;  // rad: mirror axes this close are tied
const PARALLEL_EPS = 1e-9;
const MAX_SCALE = 10000; // search bound for a line's primitive period direction

const IDENTITY: Symmetry = { linear: [1, 0, 0, 1], t: [0, 0] };

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const cross = (a: Vec2, b: Vec2): number => a[0] * b[1] - a[1] * b[0];
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const det = (s: Symmetry): number => s.linear[0] * s.linear[3] - s.linear[1] * s.linear[2];
const applySym = (s: Symmetry, p: Vec2): Vec2 => {
  const L = s.linear;
  return [L[0] * p[0] + L[1] * p[1] + s.t[0], L[2] * p[0] + L[3] * p[1] + s.t[1]];
};
const isIdentity = (s: Symmetry): boolean =>
  Math.abs(s.linear[0] - 1) <= LAT_EPS && Math.abs(s.linear[1]) <= LAT_EPS && Math.abs(s.linear[2]) <= LAT_EPS && Math.abs(s.linear[3] - 1) <= LAT_EPS;

/**
 * The skeleton symmetries (each adjusted by a lattice translation) that fix `centre`, identity
 * first. `cellSymmetries` are the bare skeleton's, modulo the cell lattice (built.cellSymmetries).
 */
export function stabilizer(cellSymmetries: Symmetry[], r: Recipe, centre: Vec2): Symmetry[] {
  const sk = r.geometry.skeleton;
  const out: Symmetry[] = [];
  for (const s of cellSymmetries) {
    if (isIdentity(s)) continue; // the identity goes first, once
    const w = toLattice(sk, sub(centre, applySym(s, centre)));
    const m = Math.round(w[0]), n = Math.round(w[1]);
    if (!(Math.abs(w[0] - m) <= LAT_EPS && Math.abs(w[1] - n) <= LAT_EPS)) continue;
    out.push({ linear: [...s.linear], t: add(s.t, fromLattice(sk, [m, n])) });
  }
  return [IDENTITY, ...out];
}

/** The reflection whose axis is closest to screen-vertical (ties: lowest axis angle in [0, π)); null when none. */
export function mirrorOf(stab: Symmetry[]): Symmetry | null {
  let best: Symmetry | null = null, bestD = Infinity, bestA = Infinity;
  for (const s of stab) {
    if (det(s) >= 0) continue;
    // A reflection's linear part is [[cos 2θ, sin 2θ], [sin 2θ, −cos 2θ]] with axis angle θ.
    let th = Math.atan2((s.linear[1] + s.linear[2]) / 2, s.linear[0]) / 2;
    if (th < 0) th += Math.PI;
    if (th >= Math.PI - ANGLE_EPS) th = 0;
    const d = Math.abs(th - Math.PI / 2);
    if (d < bestD - ANGLE_EPS || (Math.abs(d - bestD) <= ANGLE_EPS && th < bestA)) { best = s; bestD = d; bestA = th; }
  }
  return best;
}

/** Resolved point of a ref: grid refs exactly, an intersection ref at its `near` (which is its point). */
function pointOf(sk: Skeleton, ref: SnapRef): Vec2 {
  return ref.k === 'g' ? resolveGridSnap(sk, ref) : fromLattice(sk, ref.near);
}

/** A stroke's refs in a fixed order: seg/line [p, q]; a direction line [p]; arc [c, r] or [c, r, from, to]. */
function refsOf(s: Stroke): SnapRef[] {
  if (s.kind !== 'arc') return 'dir' in s ? [s.p] : [s.p, s.q];
  return s.from && s.to ? [s.c, s.r, s.from, s.to] : [s.c, s.r];
}
function withRefs(s: Stroke, id: string, refs: SnapRef[], dir?: [number, number]): Stroke {
  const extra = { seq: s.seq, ...(s.guide ? { guide: true } : {}) };
  if (s.kind === 'line' && dir) return { id, kind: 'line', p: refs[0], dir, ...extra };
  if (s.kind === 'line') return { id, kind: 'line', p: refs[0], q: refs[1], ...extra };
  if (s.kind === 'seg') return { id, kind: 'seg', p: refs[0], q: refs[1], ...extra };
  return refs.length === 4
    ? { id, kind: 'arc', c: refs[0], r: refs[1], from: refs[2], to: refs[3], ...extra }
    : { id, kind: 'arc', c: refs[0], r: refs[1], ...extra };
}

/** The centre (mm) of the lattice cell holding `first`; on a boundary, the cell `toward` lies in. */
function cellCentre(sk: Skeleton, first: Vec2, toward: Vec2): Vec2 {
  let l = toLattice(sk, first);
  const t = toLattice(sk, toward), dl = sub(t, l), n = Math.hypot(dl[0], dl[1]);
  if (n > 0) l = [l[0] + NUDGE * dl[0] / n, l[1] + NUDGE * dl[1] / n];
  if (sk.lattice === 'square') {
    // Cell (i, j) spans v ∈ [j, j+1) and, at height v, u + d·(v − j) ∈ [i, i+1): a w × h rectangle.
    const d = sk.drop[0] / sk.drop[1];
    const j = Math.floor(l[1] + FLOOR_EPS);
    const i = Math.floor(l[0] + d * (l[1] - j) + FLOOR_EPS);
    return fromLattice(sk, [i + 0.5 - d / 2, j + 0.5]);
  }
  if (sk.lattice === 'triangle') {
    // The triangle holding the point: its centroid.
    const i = Math.floor(l[0] + FLOOR_EPS), j = Math.floor(l[1] + FLOOR_EPS);
    const lower = (l[0] - i) + (l[1] - j) < 1 - FLOOR_EPS;
    return fromLattice(sk, lower ? [i + 1 / 3, j + 1 / 3] : [i + 2 / 3, j + 2 / 3]);
  }
  // Hexagon: cells are the Voronoi cells of the lattice points, so the nearest corner of the
  // parallelogram holding the point (a vertex of its equilateral Delaunay triangle).
  const p = fromLattice(sk, l);
  let best: Vec2 = [0, 0], bd = Infinity;
  for (const di of [0, 1]) for (const dj of [0, 1]) {
    const c = fromLattice(sk, [Math.floor(l[0]) + di, Math.floor(l[1]) + dj]);
    const dd = dist(c, p);
    if (dd < bd - FLOOR_EPS) { bd = dd; best = c; }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Sameness modulo the period, on resolved points

interface Shape { kind: Stroke['kind']; pts: Vec2[] } // in refsOf order
interface Period { A: Vec2; B: Vec2; det: number; tol: number }

/** The period vector w is within tol of, or null. */
function periodShift(P: Period, w: Vec2): Vec2 | null {
  const m = Math.round(cross(w, P.B) / P.det), n = Math.round(cross(P.A, w) / P.det);
  const v: Vec2 = [m * P.A[0] + n * P.B[0], m * P.A[1] + n * P.B[1]];
  return dist(w, v) <= P.tol ? v : null;
}

const gcd = (a: number, b: number): number => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };

/** The shortest period vector along direction d, or null when none is found within the search bound. */
function linePeriodVector(P: Period, d: Vec2): Vec2 | null {
  let x = cross(d, P.B) / P.det, y = cross(P.A, d) / P.det; // d in period coordinates
  const m = Math.max(Math.abs(x), Math.abs(y));
  if (!(m > 0)) return null;
  x /= m; y /= m;
  for (let s = 1; s <= MAX_SCALE; s++) {
    const a = Math.round(s * x), b = Math.round(s * y);
    if (Math.abs(s * x - a) <= LAT_EPS && Math.abs(s * y - b) <= LAT_EPS) {
      const g = gcd(a, b) || 1;
      return [(a / g) * P.A[0] + (b / g) * P.B[0], (a / g) * P.A[1] + (b / g) * P.B[1]];
    }
  }
  return null;
}

/** On the circle about c with radius rad, the point in the direction of p: an arc end as the kernel takes it. */
const onCircle = (c: Vec2, rad: number, p: Vec2): Vec2 => {
  const a = Math.atan2(p[1] - c[1], p[0] - c[0]);
  return [c[0] + rad * Math.cos(a), c[1] + rad * Math.sin(a)];
};

/** Same resolved geometry modulo the period (the kernel repeats every stroke by it). */
function sameShape(P: Period, a: Shape, b: Shape): boolean {
  if (a.kind !== b.kind || a.pts.length !== b.pts.length) return false;
  if (a.kind === 'seg') {
    for (const [p, q] of [[b.pts[0], b.pts[1]], [b.pts[1], b.pts[0]]]) {
      const v = periodShift(P, sub(p, a.pts[0]));
      if (v && dist(sub(q, v), a.pts[1]) <= P.tol) return true;
    }
    return false;
  }
  if (a.kind === 'line') {
    const da = sub(a.pts[1], a.pts[0]), db = sub(b.pts[1], b.pts[0]);
    const na = Math.hypot(da[0], da[1]), nb = Math.hypot(db[0], db[1]);
    if (!(na > 0 && nb > 0) || Math.abs(cross(da, db)) / (na * nb) > PARALLEL_EPS) return false;
    const off = cross([da[0] / na, da[1] / na], sub(b.pts[0], a.pts[0])); // b's distance across a's line
    const L = linePeriodVector(P, da);
    if (!L) return Math.abs(off) <= P.tol;
    // Period vectors move a line across itself by whole multiples of |det| / |L|.
    const step = Math.abs(P.det) / Math.hypot(L[0], L[1]);
    return Math.abs(off - step * Math.round(off / step)) <= P.tol;
  }
  const v = periodShift(P, sub(b.pts[0], a.pts[0]));
  if (!v) return false;
  const ra = dist(a.pts[1], a.pts[0]), rb = dist(b.pts[1], b.pts[0]);
  if (Math.abs(ra - rb) > P.tol) return false;
  if (a.pts.length === 2) return true;
  const ca = a.pts[0], cb = sub(b.pts[0], v);
  return dist(onCircle(ca, ra, a.pts[2]), onCircle(cb, rb, sub(b.pts[2], v))) <= P.tol
    && dist(onCircle(ca, ra, a.pts[3]), onCircle(cb, rb, sub(b.pts[3], v))) <= P.tol;
}

// ---------------------------------------------------------------------------------------------

interface Copy { refs: SnapRef[]; dir?: [number, number]; shape: Shape }

/**
 * The ops a mode applies: mirror is the identity and the near-vertical reflection; rotate is the
 * stabiliser's rotations only (det +1), for chiral patterns such as pinwheels and frets; full is the
 * whole stabiliser.
 */
function opsFor(stab: Symmetry[], mode: CopyMode): Symmetry[] {
  if (mode === 'full') return stab;
  if (mode === 'rotate') return stab.filter(s => det(s) > 0);
  const m = mirrorOf(stab);
  return m ? [stab[0], m] : [stab[0]];
}

/** The snap at q: a grid snap at the recipe's density first, else an intersection or stroke-point snap from the build. */
function snapAt(sr: Recipe, built: Built, q: Vec2, tol: number, gridOnly: boolean): SnapRef | null {
  const g = nearestSnap(snapsNear(sr, built, q, tol, { gridOnly: true }), q);
  if (g) return g.ref;
  if (gridOnly) return null;
  const x = nearestSnap(snapsNear(sr, built, q, tol).filter(c => c.ref.k !== 'g'), q);
  return x ? x.ref : null;
}

/** A periodic line between grid refs that crosses the period's sides more often than the kernel accepts. */
function tooFine([p, q]: SnapRef[], repeat: [number, number]): boolean {
  if (p.k !== 'g' || q.k !== 'g') return false;
  const lp = linePeriod(p, q, repeat);
  return lp !== null && lp.crossings > MAX_LINE_CROSSINGS;
}

/**
 * The copies of s (not normalised: beside s), deduplicated against s and each other, and how many
 * images were skipped for an unsnapped point. Spatial data (skeleton, period, snaps) come from the
 * build, so refs match the snaps the hover offers.
 */
function images(r: Recipe, built: Built, s: Stroke, mode: CopyMode): { copies: Copy[]; skipped: number } {
  const sr: Recipe = { ...r, geometry: built.geometry };
  const sk = sr.geometry.skeleton;
  const tol = built.arrangement.domain.tolMm;
  const { A, B } = periodVectors(sk, sr.geometry.repeat);
  const P: Period = { A, B, det: cross(A, B), tol };

  // A direction line is drawn as p and p + one lattice step along dir.
  const step = (dir: [number, number]): Vec2 => sub(fromLattice(sk, dir), fromLattice(sk, [0, 0]));
  const dirOf = 'dir' in s ? s.dir : null;
  const pts = refsOf(s).map(ref => pointOf(sk, ref));
  if (dirOf) pts.push(add(pts[0], step(dirOf)));
  const centre = cellCentre(sk, pts[0], pts[1]);
  const ops = opsFor(stabilizer(built.cellSymmetries, sr, centre), mode);

  const kept: Shape[] = [{ kind: s.kind, pts }];
  const copies: Copy[] = [];
  let skipped = 0;
  const gridOnly = s.kind === 'line' && !dirOf; // a two-point periodic line needs grid refs
  for (const op of ops.slice(1)) {
    const img = pts.map(p => applySym(op, p));
    if (det(op) < 0 && img.length === 4) [img[2], img[3]] = [img[3], img[2]]; // a reflection turns a CCW arc around
    const shape: Shape = { kind: s.kind, pts: img };
    if (kept.some(k => sameShape(P, k, shape))) continue;
    kept.push(shape);
    if (dirOf) { // the anchor snaps to anything; the direction's image is a lattice direction
      const ref = snapAt(sr, built, img[0], tol, false);
      const lv = sub(toLattice(sk, img[1]), toLattice(sk, img[0])), sign = Math.round(lv[0]) < 0 || (Math.round(lv[0]) === 0 && Math.round(lv[1]) < 0) ? -1 : 1;
      const d: [number, number] = [sign * Math.round(lv[0]) || 0, sign * Math.round(lv[1]) || 0]; // one sign, as the draw tool stores it
      if (!ref || Math.abs(sign * lv[0] - d[0]) > LAT_EPS || Math.abs(sign * lv[1] - d[1]) > LAT_EPS || dirPeriod(d, sr.geometry.repeat).crossings > MAX_LINE_CROSSINGS) { skipped++; continue; }
      const a = pointOf(sk, ref);
      copies.push({ refs: [ref], dir: d, shape: { kind: s.kind, pts: [a, add(a, step(d))] } });
      continue;
    }
    const snapped: SnapRef[] = [];
    for (const q of img) {
      const ref = snapAt(sr, built, q, tol, gridOnly);
      if (!ref) break;
      snapped.push(ref);
    }
    if (snapped.length < img.length) { skipped++; continue; }
    if (gridOnly && tooFine(snapped, sr.geometry.repeat)) { skipped++; continue; } // the kernel refuses it
    copies.push({ refs: snapped, shape: { kind: s.kind, pts: snapped.map(ref => pointOf(sk, ref)) } });
  }
  return { copies, skipped };
}

/**
 * The stroke s (stamped and normalised, as drawClick makes it) and its copies under the mode, each
 * copy with s's seq, a fresh id and normalised refs. One commit adds them all: one undo step.
 */
export function replicate(r: Recipe, built: Built, s: Stroke, mode: CopyMode): { strokes: Stroke[]; skipped: number } {
  const { copies, skipped } = images(r, built, s, mode);
  const seq = s.seq ?? nextSeq(r);
  const used = new Set([...r.geometry.strokes.map(x => x.id), s.id]);
  const strokes: Stroke[] = [s];
  let n = 2;
  for (const c of copies) {
    let id = `u${seq}.${n++}`;
    while (used.has(id)) id = `u${seq}.${n++}`;
    used.add(id);
    strokes.push(normalizeStroke(r, withRefs({ ...s, seq }, id, c.refs, c.dir)));
  }
  return { strokes, skipped };
}

/** Curves (mm) of a resolved shape moved by shift, as the rubber band draws them: a line as its segment p→q. */
function curvesOf(sh: Shape, shift: Vec2): Curve[] {
  const p = sh.pts.map(v => add(v, shift));
  if (sh.kind !== 'arc') return [{ kind: 'seg', a: p[0], b: p[1] }];
  const rad = dist(p[1], p[0]);
  if (p.length === 2) return [{ kind: 'arc', c: p[0], r: rad, t0: 0, t1: TAU }];
  const t0 = Math.atan2(p[2][1] - p[0][1], p[2][0] - p[0][0]);
  const span = ((Math.atan2(p[3][1] - p[0][1], p[3][0] - p[0][0]) - t0) % TAU + TAU) % TAU;
  return span > 0 ? [{ kind: 'arc', c: p[0], r: rad, t0, t1: t0 + span }] : [];
}

/**
 * The copies replicate would commit for s, as curves beside the rubber band: `at` is where s's
 * first point is on screen (s itself is normalised into the base repeat unit).
 */
export function previewCopies(r: Recipe, built: Built, s: Stroke, mode: CopyMode, at: Vec2): Curve[] {
  const { copies } = images(r, built, s, mode);
  const shift = sub(at, pointOf(built.geometry.skeleton, refsOf(s)[0]));
  return copies.flatMap(c => curvesOf(c.shape, shift));
}
