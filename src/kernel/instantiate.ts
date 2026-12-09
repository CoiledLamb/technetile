// Stroke resolution, erasures and periodic clipping.
//
// A recipe (skeleton + user strokes + erasures) becomes the curves of one period (`Resolved`),
// then every periodic translate of those curves is clipped to the fundamental parallelogram
// F = O + [0,1]·A + [0,1]·B (`Piece`s; Task 5 arranges them, Task 6 glues F's sides).
//
// Conventions
// - Closed strokes have exactly one curve. A periodic line is the segment p → p + L, where L is
//   the smallest period vector along its direction; its parameter space [0,1] is cyclic (0 ≡ 1)
//   and p is a representation seam, never a vertex. A full circle is the arc [0, 2π] (see the
//   full-circle conventions in curves.ts).
// - Wherever two curves may meet (x-snaps, erasure cuts, erasure picking, domain validation,
//   clipping), the translates to test come from `translatesNear` on bounding boxes, so strokes
//   longer than the period behave like any other.
// - Every tolerance derives from tolMm = 1e-6·min(|a|, |b|).
// - Erasures (spec §5.3, §12.4) apply in recipe order. Each picks the curve of its stroke S nearest
//   `near` and removes the span between neighbouring cuts, with every part of S (any translate)
//   overlapping it. The cuts are S's hits and overlap ends with its own translates and with the
//   non-guide strokes edited before the erasure: stroke `seq` (default 0) < erasure `seq` (default
//   +∞, i.e. after every stroke, which is how recipes without `seq` behave). A stroke drawn later
//   across an erased span therefore never brings part of it back. The other strokes are cut against
//   as they stand when the erasure applies (after the erasures before it, except those of the same stamped `seq`: one edit). Roles pick their span
//   the same way (`spanOf`, used by classes.ts).

import { bbox, closestParam, intersect, length, overlap, pointAt, split, translate, type Arc, type Curve, type Seg } from './curves';
import { GeometryError } from './errors';
import { fromLattice, latticeBasis, periodVectors, validateSkeleton } from './lattice';
import { ratAdd, ratSub } from './rational';
import { skeletonStrokes } from './skeleton';
import { resolveGridSnap } from './snaps';
import type { EdgeRef, Geometry, Rat, Skeleton, SnapRef, Stroke, Vec2 } from './types';

export interface Domain { O: Vec2; A: Vec2; B: Vec2; tolMm: number; flatMm: number; minCellMm: number }
/** Geometry of one period, after erasures. `closed` = one curve that is a whole closed loop on the torus. */
export interface Resolved { stroke: string; strokeIndex: number; guide: boolean; seq: number; curves: Curve[]; closed: boolean }
/** A curve clipped to F; closedLoop = a whole closed curve lying strictly inside F. */
export interface Piece { curve: Curve; stroke: string; strokeIndex: number; closedLoop: boolean }

const TAU = 2 * Math.PI;
const TOL_REL = 1e-6; // tolMm = TOL_REL·min(|a|,|b|)
const FLAT_REL = 1e-4; // flatMm = FLAT_REL·min(|a|,|b|)
const O_FRAC: Vec2 = [0.38196601125, 0.27639320225]; // first offset of F, in fractions of a, b
const O_STEP: Vec2 = [0.0137, 0.0071]; // retry step of the offset, in fractions of a, b
const O_RETRIES = 8;
const SIDE_CLEAR = 10; // × tolMm: features closer than this to an F side reject the offset
const ERASE_REACH = 0.25; // × minCellMm: farthest an erasure may be from its stroke
const BOX_PAD = 2; // × tolMm: slack on target boxes so touching bboxes are not missed
const FULL_REL = 1e-12; // same full-circle test as curves.ts
const MAX_TRANSLATE_INDEX = 1 << 20; // translatesNear: largest |m|, |n| (valid recipes stay within a few hundred)
const MAX_TRANSLATES = 1 << 22; // translatesNear: most candidate (m, n) pairs in one call

type Box = [Vec2, Vec2];
type GSnap = Extract<SnapRef, { k: 'g' }>;
interface Ctx { s: Skeleton; repeat: [number, number]; a: Vec2; b: Vec2; A: Vec2; B: Vec2; tolMm: number; minCellMm: number }

// ---------------------------------------------------------------------------------------------
// Small helpers

const add = (p: Vec2, q: Vec2): Vec2 => [p[0] + q[0], p[1] + q[1]];
const sub = (p: Vec2, q: Vec2): Vec2 => [p[0] - q[0], p[1] - q[1]];
const cross = (p: Vec2, q: Vec2): number => p[0] * q[1] - p[1] * q[0];
const dist = (p: Vec2, q: Vec2): number => Math.hypot(p[0] - q[0], p[1] - q[1]);
const pad = (bx: Box, d: number): Box => [[bx[0][0] - d, bx[0][1] - d], [bx[1][0] + d, bx[1][1] + d]];
const shiftOf = (d: { A: Vec2; B: Vec2 }, m: number, n: number): Vec2 => [m * d.A[0] + n * d.B[0], m * d.A[1] + n * d.B[1]];
const modTau = (x: number): number => { const m = x % TAU; return m < 0 ? m + TAU : m; };
const isFullArc = (c: Curve): boolean => c.kind === 'arc' && c.t1 - c.t0 >= TAU * (1 - FULL_REL);
const startOf = (c: Curve): number => (c.kind === 'seg' ? 0 : c.t0);
const endOf = (c: Curve): number => (c.kind === 'seg' ? 1 : c.t1);
/** tolMm in c's parameter space. */
const paramTol = (c: Curve, tolMm: number): number => tolMm / (c.kind === 'seg' ? length(c) : c.r);

function gcd(x: number, y: number): number {
  x = Math.abs(x); y = Math.abs(y);
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}
const lcm = (x: number, y: number): number => (x / gcd(x, y)) * y;

function context(g: Geometry): Ctx {
  validateSkeleton(g.skeleton, g.repeat);
  const { a, b } = latticeBasis(g.skeleton);
  const { A, B } = periodVectors(g.skeleton, g.repeat);
  const minCellMm = Math.min(Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1]));
  return { s: g.skeleton, repeat: g.repeat, a, b, A, B, tolMm: TOL_REL * minCellMm, minCellMm };
}

/** Sub-curve of c over [s, e] in c's own parameter space (exact end points where s, e are ends). */
function subCurve(c: Curve, s: number, e: number): Curve {
  if (c.kind === 'seg') return { kind: 'seg', a: pointAt(c, s), b: pointAt(c, e) };
  return { kind: 'arc', c: [c.c[0], c.c[1]], r: c.r, t0: s, t1: e };
}

// ---------------------------------------------------------------------------------------------
// Translates

/**
 * All (m, n) whose translate curveBox + m·A + n·B overlaps targetBox (inclusive). The translation
 * must lie in the Minkowski box [target.lo − curve.hi, target.hi − curve.lo]; candidates come from
 * that box's corners in (A, B) coordinates and are then tested exactly. An empty target box gives
 * no translates; non-finite boxes or a range beyond MAX_TRANSLATE_INDEX / MAX_TRANSLATES throw
 * GeometryError('internal') (validated input never gets there) instead of looping.
 */
export function translatesNear(curveBox: [Vec2, Vec2], targetBox: [Vec2, Vec2], d: { A: Vec2; B: Vec2 }): [number, number][] {
  const lo: Vec2 = [targetBox[0][0] - curveBox[1][0], targetBox[0][1] - curveBox[1][1]];
  const hi: Vec2 = [targetBox[1][0] - curveBox[0][0], targetBox[1][1] - curveBox[0][1]];
  const det = cross(d.A, d.B);
  if (det === 0 || !Number.isFinite(det) || ![...lo, ...hi].every(Number.isFinite)) {
    throw new GeometryError('internal', `translatesNear: non-finite boxes or degenerate period (${JSON.stringify([curveBox, targetBox])})`);
  }
  if (lo[0] > hi[0] || lo[1] > hi[1]) return [];
  let mLo = Infinity, mHi = -Infinity, nLo = Infinity, nHi = -Infinity;
  for (const v of [lo, hi, [lo[0], hi[1]], [hi[0], lo[1]]] as Vec2[]) {
    const m = cross(v, d.B) / det, n = cross(d.A, v) / det;
    mLo = Math.min(mLo, m); mHi = Math.max(mHi, m);
    nLo = Math.min(nLo, n); nHi = Math.max(nHi, n);
  }
  const m0 = Math.floor(mLo), m1 = Math.ceil(mHi), n0 = Math.floor(nLo), n1 = Math.ceil(nHi);
  // Far or huge ranges would loop for ever (m++ is a no-op past 2^53) or exhaust memory.
  if (![m0, m1, n0, n1].every(x => Math.abs(x) <= MAX_TRANSLATE_INDEX) || (m1 - m0 + 1) * (n1 - n0 + 1) > MAX_TRANSLATES) {
    throw new GeometryError('internal', `translatesNear: range m ${m0}..${m1}, n ${n0}..${n1} is too large`);
  }
  const out: [number, number][] = [];
  for (let m = m0; m <= m1; m++) {
    for (let n = n0; n <= n1; n++) {
      const t = shiftOf(d, m, n);
      if (t[0] >= lo[0] && t[0] <= hi[0] && t[1] >= lo[1] && t[1] <= hi[1]) out.push([m, n]);
    }
  }
  return out;
}

/**
 * Every point where curve set P meets curve set Q, over Q's translates: isolated hits plus overlap
 * interval endpoints. `same` excludes each curve's identity translate against itself, and for a
 * closed periodic line also its own continuation (translates along its direction), whose touches
 * are only the representation seam.
 */
function meetPoints(P: Curve[], Q: Curve[], ctx: Ctx, same: false | { closedLine: boolean }): Vec2[] {
  const pts: Vec2[] = [];
  const det = Math.abs(cross(ctx.A, ctx.B));
  P.forEach((p, i) => {
    const box = pad(bbox(p), BOX_PAD * ctx.tolMm);
    Q.forEach((q, j) => {
      const self = same !== false && i === j;
      for (const [m, n] of translatesNear(bbox(q), box, ctx)) {
        if (self && m === 0 && n === 0) continue;
        const v = shiftOf(ctx, m, n);
        if (self && same.closedLine && p.kind === 'seg' && Math.abs(cross(v, sub(p.b, p.a))) < 0.5 * det) continue;
        const qT = translate(q, v);
        for (const h of intersect(p, qT, ctx.tolMm)) pts.push(h.pt);
        for (const ov of overlap(p, qT, ctx.tolMm)) pts.push(pointAt(p, ov.p[0]), pointAt(p, ov.p[1]));
      }
    });
  });
  return pts;
}

/** p shifted by the period vector that brings it nearest to target. */
function nearestCopy(p: Vec2, target: Vec2, ctx: Ctx): Vec2 {
  const w = sub(target, p);
  const det = cross(ctx.A, ctx.B);
  const m0 = Math.round(cross(w, ctx.B) / det), n0 = Math.round(cross(ctx.A, w) / det);
  let best: Vec2 = p, bestD = Infinity;
  for (let m = m0 - 2; m <= m0 + 2; m++) {
    for (let n = n0 - 2; n <= n0 + 2; n++) {
      const q = add(p, shiftOf(ctx, m, n));
      const d = dist(q, target);
      if (d < bestD) { best = q; bestD = d; }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Stroke resolution

type Outcome = { curves: Curve[]; closed: boolean } | { notice: string };

function snapPoint(ref: SnapRef, ctx: Ctx, done: Map<string, Resolved>): Vec2 | null {
  if (ref.k === 'g') return resolveGridSnap(ctx.s, ref);
  if (ref.k === 'f') return fromLattice(ctx.s, ref.near);
  if (ref.k === 'p') {
    const p = strokePoint(done.get(ref.s), ref.f[0] / ref.f[1], ctx.s.rotationDeg);
    return p && nearestCopy(p, fromLattice(ctx.s, ref.near), ctx);
  }
  const ra = done.get(ref.a), rb = done.get(ref.b);
  if (!ra || !rb) return null;
  const pts = meetPoints(ra.curves, rb.curves, ctx, ra === rb ? { closedLine: ra.closed && ra.curves[0]?.kind === 'seg' } : false);
  const target = fromLattice(ctx.s, ref.near);
  let best: Vec2 | null = null, bestD = Infinity;
  for (const p of pts) {
    const q = nearestCopy(p, target, ctx);
    const d = dist(q, target);
    if (d < bestD) { best = q; bestD = d; }
  }
  return best;
}

/**
 * The point a fraction f along a resolved stroke (period copy 0): a segment from its first point,
 * an arc from its start counter-clockwise, a full circle counter-clockwise from the skeleton's x
 * axis (its rotation). null for a periodic line or a stroke that did not resolve.
 */
/** The point a fraction f along resolved stroke r in period copy 0 (a full circle starts on the skeleton's x axis, turned by rotationDeg); null for a periodic line. */
export function strokePoint(r: Resolved | undefined, f: number, rotationDeg: number): Vec2 | null {
  const c = r?.curves[0];
  if (!r || !c || r.curves.length !== 1) return null;
  if (c.kind === 'seg') return r.closed ? null : [c.a[0] + f * (c.b[0] - c.a[0]), c.a[1] + f * (c.b[1] - c.a[1])];
  const t = r.closed ? (rotationDeg * Math.PI) / 180 + f * TAU : c.t0 + f * (c.t1 - c.t0);
  return [c.c[0] + c.r * Math.cos(t), c.c[1] + c.r * Math.sin(t)];
}

/**
 * The stroke points the editor offers as snaps (period copy 0): the midpoint of every user segment
 * and arc, and points round every full circle at the lattice's own angles (every 45° on a square
 * lattice, every 30° on a triangle or hexagon one). Skeleton strokes have none (their midpoints are
 * grid snaps), periodic lines have none. Pass the pre-erasure strokes.
 */
export function strokePoints(g: Geometry, resolved: Resolved[]): { s: string; f: Rat; p: Vec2 }[] {
  const ctx = context(g);
  const user = new Set(g.strokes.map(s => s.id));
  const steps = g.skeleton.lattice === 'square' ? 8 : 12;
  const round: Rat[] = Array.from({ length: steps }, (_, k) => [k, steps]);
  const out: { s: string; f: Rat; p: Vec2 }[] = [];
  for (const r of resolved) {
    if (!user.has(r.stroke)) continue;
    const fs: Rat[] = r.closed && r.curves[0]?.kind === 'arc' ? round : [[1, 2]];
    for (const f of fs) { const p = strokePoint(r, f[0] / f[1], ctx.s.rotationDeg); if (p) out.push({ s: r.stroke, f, p }); }
  }
  return out;
}

const latticeRat = (r: GSnap): [Rat, Rat] => [ratAdd([r.i, 1], r.u), ratAdd([r.j, 1], r.v)];

/**
 * The period of a periodic line through grid snaps p and q: its primitive lattice direction
 * (du, dv) and the smallest k with k·du ≡ 0 (mod N) and k·dv ≡ 0 (mod M), so p + k·(du, dv) (in
 * cells) is p's copy one line period on. `crossings` = k·|du|/N + k·|dv|/M is how often one
 * period of the line crosses the sides of F. null when p and q coincide.
 */
export function linePeriod(p: GSnap, q: GSnap, repeat: [number, number]): LinePeriod | null {
  const [pu, pv] = latticeRat(p), [qu, qv] = latticeRat(q);
  const [nu, du0] = ratSub(qu, pu), [nv, dv0] = ratSub(qv, pv);
  const den = lcm(du0, dv0);
  const iu = nu * (den / du0), iv = nv * (den / dv0);
  const h = gcd(iu, iv);
  if (h === 0) return null;
  return dirPeriod([iu / h, iv / h], repeat);
}

export type LinePeriod = { du: number; dv: number; k: number; crossings: number };

/** linePeriod for a primitive lattice direction (du, dv) given outright. */
export function dirPeriod([du, dv]: [number, number], repeat: [number, number]): LinePeriod {
  const [N, M] = repeat;
  const k = lcm(N / gcd(N, du), M / gcd(M, dv));
  return { du, dv, k, crossings: (k * Math.abs(du)) / N + (k * Math.abs(dv)) / M };
}

/** A periodic line's period, whichever form it takes; null when degenerate or not resolvable that way. */
export function strokeLinePeriod(st: Extract<Stroke, { kind: 'line' }>, repeat: [number, number]): LinePeriod | null {
  if ('dir' in st) return dirPeriod(st.dir, repeat);
  return st.p.k === 'g' && st.q.k === 'g' ? linePeriod(st.p, st.q, repeat) : null;
}

function lineGeometry(st: Extract<Stroke, { kind: 'line' }>, ctx: Ctx, done: Map<string, Resolved>): Outcome {
  if (!('dir' in st) && (st.p.k !== 'g' || st.q.k !== 'g')) return { notice: `stroke ${st.id}: periodic line needs grid snaps` };
  const lp = strokeLinePeriod(st, ctx.repeat);
  if (lp === null) return { notice: `stroke ${st.id}: degenerate` };
  const { du, dv, k } = lp;
  const [N, M] = ctx.repeat;
  const p = snapPoint(st.p, ctx, done);
  if (!p) return { notice: `stroke ${st.id}: snap did not resolve` };
  const q = add(p, shiftOf(ctx, (k * du) / N, (k * dv) / M)); // p + L, L a period vector
  if (dist(p, q) < ctx.tolMm) return { notice: `stroke ${st.id}: degenerate` };
  return { curves: [{ kind: 'seg', a: p, b: q }], closed: true };
}

function strokeGeometry(st: Stroke, ctx: Ctx, done: Map<string, Resolved>): Outcome {
  const unresolved = { notice: `stroke ${st.id}: snap did not resolve` };
  const degenerate = { notice: `stroke ${st.id}: degenerate` };
  const tol = ctx.tolMm;
  if (st.kind === 'seg') {
    const p = snapPoint(st.p, ctx, done), q = snapPoint(st.q, ctx, done);
    if (!p || !q) return unresolved;
    if (!(dist(p, q) >= tol)) return degenerate;
    return { curves: [{ kind: 'seg', a: p, b: q }], closed: false };
  }
  if (st.kind === 'line') return lineGeometry(st, ctx, done);
  if ((st.from === undefined) !== (st.to === undefined)) return degenerate;
  const c = snapPoint(st.c, ctx, done), rp = snapPoint(st.r, ctx, done);
  const from = st.from && snapPoint(st.from, ctx, done), to = st.to && snapPoint(st.to, ctx, done);
  if (!c || !rp || from === null || to === null) return unresolved;
  const r = dist(rp, c);
  if (!(r >= tol)) return degenerate;
  if (!from || !to) return { curves: [{ kind: 'arc', c, r, t0: 0, t1: TAU }], closed: true };
  if (!(dist(from, c) >= tol) || !(dist(to, c) >= tol)) return degenerate;
  const t0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
  const span = modTau(Math.atan2(to[1] - c[1], to[0] - c[0]) - t0);
  if (!(Math.min(span, TAU - span) >= tol / r)) return degenerate;
  return { curves: [{ kind: 'arc', c, r, t0, t1: t0 + span }], closed: false };
}

function resolveSnaps(g: Geometry, ctx: Ctx): { resolved: Resolved[]; notices: string[] } {
  const all = [...skeletonStrokes(g.skeleton, g.repeat), ...g.strokes];
  const ids = new Set<string>();
  for (const st of all) {
    if (ids.has(st.id)) throw new GeometryError('duplicate-id', `stroke id ${st.id} appears more than once`);
    ids.add(st.id);
  }
  const done = new Map<string, Resolved>();
  const resolved: Resolved[] = [];
  const notices: string[] = [];
  all.forEach((st, strokeIndex) => {
    const out = strokeGeometry(st, ctx, done);
    if ('notice' in out) { notices.push(out.notice); return; }
    const r: Resolved = { stroke: st.id, strokeIndex, guide: st.guide === true, seq: st.seq ?? 0, curves: out.curves, closed: out.closed };
    resolved.push(r);
    done.set(st.id, r);
  });
  return { resolved, notices };
}

// ---------------------------------------------------------------------------------------------
// Erasures

/** c and d lie on one line or one circle (within tolMm). */
function sameCarrier(c: Curve, d: Curve, tolMm: number): boolean {
  if (c.kind === 'arc' || d.kind === 'arc') return c.kind === 'arc' && d.kind === 'arc' && dist(c.c, d.c) + Math.abs(c.r - d.r) <= tolMm;
  const u = sub(c.b, c.a), L = Math.hypot(u[0], u[1]);
  return Math.abs(cross(u, sub(d.a, c.a))) / L <= tolMm && Math.abs(cross(u, sub(d.b, c.a))) / L <= tolMm;
}

/**
 * Cut parameters on S.curves[ci]: hits and overlap ends with S's own translates and with the
 * non-guide strokes whose seq is lower than `seq` (+∞: every non-guide stroke). Only real ends
 * cut: an overlap end counts where the other curve ends there (where only c ends, it is c's own
 * end, or for a closed S its representation seam), and a closed stroke (periodic line, full circle)
 * on c's own carrier never ends, so its translates there give no cuts at all.
 */
function cutParams(S: Resolved, ci: number, resolved: Resolved[], ctx: Ctx, seq: number): number[] {
  const c = S.curves[ci];
  const box = pad(bbox(c), BOX_PAD * ctx.tolMm);
  const det = Math.abs(cross(ctx.A, ctx.B));
  const ts: number[] = [];
  for (const R of resolved) {
    if (R !== S && (R.guide || !(R.seq < seq))) continue;
    R.curves.forEach((o, oj) => {
      const self = R === S && oj === ci;
      for (const [m, n] of translatesNear(bbox(o), box, ctx)) {
        if (self && m === 0 && n === 0) continue;
        const v = shiftOf(ctx, m, n);
        // A closed periodic line only touches its own continuation at the representation seam.
        if (self && S.closed && c.kind === 'seg' && Math.abs(cross(v, sub(c.b, c.a))) < 0.5 * det) continue;
        const oT = translate(o, v);
        if (R.closed && sameCarrier(c, oT, ctx.tolMm)) continue;
        for (const h of intersect(c, oT, ctx.tolMm)) ts.push(h.tp);
        // Overlap q-ends are snapped exactly to oT's end parameters (curves.ts' carriers).
        for (const ov of overlap(c, oT, ctx.tolMm)) for (let k = 0; k < 2; k++) if (ov.q[k] === startOf(oT) || ov.q[k] === endOf(oT)) ts.push(ov.p[k]);
      }
    });
  }
  return ts;
}

/** Point of a closed periodic line at cyclic parameter u ∈ [0, 2) (past 1 = beyond p + L). */
function lineAt(c: Seg, u: number): Vec2 {
  if (u <= 1) return pointAt(c, u);
  return [c.b[0] + (u - 1) * (c.b[0] - c.a[0]), c.b[1] + (u - 1) * (c.b[1] - c.a[1])];
}

/** The part of c over [s, e]; for a closed curve e may run past its end (one period at most). */
function spanCurve(c: Curve, s: number, e: number, closed: boolean): Curve {
  if (closed && c.kind === 'seg') return { kind: 'seg', a: lineAt(c, s), b: lineAt(c, e) };
  return subCurve(c, s, e);
}

/**
 * The span of c (between consecutive cut parameters) containing t, as [s, e] in c's parameter
 * space. Closed curves have cyclic spans (e may exceed the end); with fewer than two distinct
 * cuts the span is the whole loop.
 */
function spanAt(c: Curve, ts: number[], t: number, closed: boolean, tolMm: number): [number, number] {
  const lo = startOf(c), hi = endOf(c);
  const pt = paramTol(c, tolMm);
  if (!closed) {
    const cuts = [lo];
    for (const x of ts.filter(x => x > lo + pt && x < hi - pt).sort((x, y) => x - y)) if (x - cuts[cuts.length - 1] > pt) cuts.push(x);
    cuts.push(hi);
    let i = 0;
    while (i + 2 < cuts.length && cuts[i + 1] <= t) i++;
    return [cuts[i], cuts[i + 1]];
  }
  const P = hi - lo;
  const norm = (x: number): number => {
    let y = (x - lo) % P;
    if (y < 0) y += P;
    return y > P - pt ? 0 : y;
  };
  const xs: number[] = [];
  for (const x of ts.map(norm).sort((x, y) => x - y)) if (xs.length === 0 || x - xs[xs.length - 1] > pt) xs.push(x);
  if (xs.length <= 1) return [lo, hi];
  const x = norm(t);
  const i = xs.findIndex((v, k) => k + 1 < xs.length && v <= x && x < xs[k + 1]);
  return i < 0 ? [lo + xs[xs.length - 1], lo + xs[0] + P] : [lo + xs[i], lo + xs[i + 1]];
}

/**
 * c minus the parameter intervals `cut` (each [a, b] with a ≤ b). Open curves keep the gaps
 * inside [start, end]. Closed curves treat intervals cyclically; each remaining gap becomes one
 * open curve starting after a removed interval (so it never straddles the seam). Gaps no longer
 * than tolMm are dropped.
 */
function subtract(c: Curve, cut: [number, number][], closed: boolean, tolMm: number): Curve[] {
  const lo = startOf(c), hi = endOf(c);
  const pt = paramTol(c, tolMm);
  const P = hi - lo;
  let iv: [number, number][] = [];
  if (!closed) {
    for (const [a, b] of cut) { const x = Math.max(a, lo), y = Math.min(b, hi); if (y > x) iv.push([x, y]); }
  } else {
    for (const [a, b] of cut) {
      if (b - a >= P - pt) return [];
      let x = (a - lo) % P;
      if (x < 0) x += P;
      const y = x + (b - a);
      if (y <= P) iv.push([lo + x, lo + y]);
      else iv.push([lo + x, hi], [lo, lo + y - P]);
    }
  }
  iv.sort((u, v) => u[0] - v[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of iv) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1] + pt) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  iv = merged;
  const gaps: [number, number][] = [];
  if (!closed) {
    let from = lo;
    for (const [a, b] of iv) { gaps.push([from, a]); from = b; }
    gaps.push([from, hi]);
  } else {
    if (iv.length === 0) return [c];
    for (let k = 0; k < iv.length; k++) gaps.push([iv[k][1], k + 1 < iv.length ? iv[k + 1][0] : iv[0][0] + P]);
  }
  return gaps.filter(([a, b]) => b - a > pt).map(([a, b]) => spanCurve(c, a, b, closed));
}

/**
 * The span an edge ref picks: the curve of its stroke S nearest `near` (any translate, within
 * ERASE_REACH × minCellMm), between the neighbouring cuts around the nearest point, cut as
 * cutParams says against the strokes with seq below the ref's (none: +∞, every stroke). null when
 * S is not among `resolved` or too far.
 */
function pickSpan(ctx: Ctx, byId: Map<string, Resolved>, resolved: Resolved[], ref: EdgeRef, before?: Resolved[]): { S: Resolved; ci: number; s: number; e: number } | null {
  const S = byId.get(ref.stroke);
  if (!S) return null;
  const reach = ERASE_REACH * ctx.minCellMm;
  const target = fromLattice(ctx.s, ref.near);
  const tbox = pad([target, target], reach);
  let ci = -1, bestT = 0, bestD = Infinity;
  for (let i = 0; i < S.curves.length; i++) {
    const c = S.curves[i];
    for (const [m, n] of translatesNear(bbox(c), tbox, ctx)) {
      const cp = closestParam(translate(c, shiftOf(ctx, m, n)), target);
      if (cp.dist < bestD) { ci = i; bestT = cp.t; bestD = cp.dist; }
    }
  }
  if (ci < 0 || !(bestD <= reach)) return null;
  const [s, e] = spanAt(S.curves[ci], cutParams(S, ci, before ? before.map(r => (r.stroke === S.stroke ? S : r)) : resolved, ctx, ref.seq ?? Infinity), bestT, S.closed, ctx.tolMm);
  return { S, ci, s, e };
}

/** p (mm) lies within d of curve c in some period copy (period vectors A, B). */
export function nearCurve(c: Curve, p: Vec2, d: number, period: { A: Vec2; B: Vec2 }): boolean {
  return translatesNear(bbox(c), [[p[0] - d, p[1] - d], [p[0] + d, p[1] + d]], period)
    .some(([m, n]) => closestParam(translate(c, shiftOf(period, m, n)), p).dist <= d);
}

/**
 * The span (one curve, one period copy) that edge ref `ref` picks among the strokes `resolved` as
 * they stand, exactly as an erasure picks it: see pickSpan. Roles use it (classes.ts) on the
 * strokes as they stood at the role's seq. null when the ref finds no curve within reach.
 */
export function spanOf(g: Geometry, resolved: Resolved[], ref: EdgeRef): Curve | null {
  const p = pickSpan(context(g), new Map(resolved.map(r => [r.stroke, r])), resolved, ref);
  return p && spanCurve(p.S.curves[p.ci], p.s, p.e, p.S.closed);
}

/**
 * Applies the erasures in order. The span picked on S (pickSpan: cut as cutParams says, against
 * strokes before the erasure's seq) is removed together with every part of S, in any translate,
 * that overlaps a translate of it, so the edge disappears on the torus even when S overlaps its
 * own translates.
 */
function applyErasures(g: Geometry, ctx: Ctx, resolved: Resolved[], notices: string[], spans?: (Curve | null)[]): void {
  const byId = new Map(resolved.map(r => [r.stroke, r]));
  // Erasures with one stamped seq are one edit: they cut against the other strokes as they stood
  // before the edit, so erasing a span where two strokes overlap picks the same span on both.
  let batchSeq: number | undefined;
  let before: Resolved[] | undefined;
  g.erasures.forEach((er, k) => {
    if (er.seq === undefined || er.seq !== batchSeq) { batchSeq = er.seq; before = er.seq === undefined ? undefined : resolved.map(r => ({ ...r })); }
    const picked = pickSpan(ctx, byId, resolved, er, before);
    if (!picked) { spans?.push(null); notices.push(`erasure ${k}: no edge near [${er.near[0]}, ${er.near[1]}] on ${er.stroke}`); return; }
    const { S, ci, s, e } = picked;
    const c = S.curves[ci];
    const removed = spanCurve(c, s, e, S.closed);
    spans?.push(removed);
    const next: Curve[] = [];
    S.curves.forEach((cj, j) => {
      const cut: [number, number][] = j === ci ? [[s, e]] : [];
      for (const [m, n] of translatesNear(bbox(removed), pad(bbox(cj), BOX_PAD * ctx.tolMm), ctx)) {
        for (const ov of overlap(cj, translate(removed, shiftOf(ctx, m, n)), ctx.tolMm)) {
          cut.push([Math.min(ov.p[0], ov.p[1]), Math.max(ov.p[0], ov.p[1])]);
        }
      }
      next.push(...(cut.length === 0 ? [cj] : subtract(cj, cut, S.closed, ctx.tolMm)));
    });
    S.curves = next;
    S.closed = false;
  });
}

export function resolveStrokes(g: Geometry): { resolved: Resolved[]; notices: string[] } {
  const ctx = context(g);
  const { resolved, notices } = resolveSnaps(g, ctx);
  applyErasures(g, ctx, resolved, notices);
  return { resolved, notices };
}

/**
 * The span each erasure removes, in recipe order (null: it found no edge, a notice in the build):
 * one curve on its stroke's own curve (period copy 0), exactly as applyErasures picks it. The
 * editor rewrites erasures from these (a fresh `near` at the span's middle, never a boundary).
 */
export function erasureSpans(g: Geometry): (Curve | null)[] {
  const ctx = context(g);
  const { resolved, notices } = resolveSnaps(g, ctx);
  const spans: (Curve | null)[] = [];
  applyErasures(g, ctx, resolved, notices, spans);
  return spans;
}

/**
 * For each pair of resolved strokes (a before b in stroke order), every point where they meet:
 * exactly the points an x-snap { k: 'x', a, b } chooses from (each stands for all its period
 * copies; resolution takes the copy nearest `near`). Then, for each stroke, where it meets its own
 * period copies (a === b, with the same exclusions snapPoint applies). The self pairs come last so
 * a point that is also a two-stroke meet keeps its two-stroke ref when callers deduplicate in order.
 * Pass the pre-erasure strokes, as x-snap resolution sees them.
 */
export function strokeMeets(g: Geometry, resolved: Resolved[]): { a: string; b: string; pts: Vec2[] }[] {
  const ctx = context(g);
  const out: { a: string; b: string; pts: Vec2[] }[] = [];
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      out.push({ a: resolved[i].stroke, b: resolved[j].stroke, pts: meetPoints(resolved[i].curves, resolved[j].curves, ctx, false) });
    }
  }
  for (const r of resolved) {
    const pts = meetPoints(r.curves, r.curves, ctx, { closedLine: r.closed && r.curves[0]?.kind === 'seg' });
    if (pts.length > 0) out.push({ a: r.stroke, b: r.stroke, pts });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Domain

/** Points that must stay clear of F's sides: open-curve ends, meets, side-direction arc extrema. */
function specialPoints(solid: Resolved[], ctx: Ctx): Vec2[] {
  const pts: Vec2[] = [];
  const angA = Math.atan2(ctx.A[1], ctx.A[0]), angB = Math.atan2(ctx.B[1], ctx.B[0]);
  const extrema = [angA + Math.PI / 2, angA - Math.PI / 2, angB + Math.PI / 2, angB - Math.PI / 2];
  for (const R of solid) {
    for (const c of R.curves) {
      if (!R.closed) pts.push(pointAt(c, startOf(c)), pointAt(c, endOf(c)));
      if (c.kind === 'arc') {
        for (const th of extrema) {
          const x = modTau(th - c.t0);
          if (isFullArc(c) || x <= c.t1 - c.t0) pts.push(pointAt(c, c.t0 + x));
        }
      }
    }
  }
  for (let i = 0; i < solid.length; i++) {
    const Ri = solid[i];
    pts.push(...meetPoints(Ri.curves, Ri.curves, ctx, { closedLine: Ri.closed && Ri.curves[0]?.kind === 'seg' }));
    for (let j = i + 1; j < solid.length; j++) pts.push(...meetPoints(Ri.curves, solid[j].curves, ctx, false));
  }
  return pts;
}

function offsetClear(O: Vec2, pts: Vec2[], closedLines: Seg[], curves: Curve[], ctx: Ctx): boolean {
  const { A, B } = ctx;
  const det = cross(A, B);
  const hA = Math.abs(det) / Math.hypot(B[0], B[1]); // spacing of the L/R side lines
  const hB = Math.abs(det) / Math.hypot(A[0], A[1]); // spacing of the D/U side lines
  const clear = SIDE_CLEAR * ctx.tolMm;
  const fr = (x: number): number => Math.abs(x - Math.round(x));
  const alpha = (p: Vec2): number => cross(sub(p, O), B) / det;
  const beta = (p: Vec2): number => cross(A, sub(p, O)) / det;
  for (const p of pts) if (fr(alpha(p)) * hA < clear || fr(beta(p)) * hB < clear) return false;
  for (const l of closedLines) {
    const d = sub(l.b, l.a);
    if (Math.abs(cross(d, A)) < 0.5 * Math.abs(det) && fr(beta(l.a)) * hB < clear) return false;
    if (Math.abs(cross(d, B)) < 0.5 * Math.abs(det) && fr(alpha(l.a)) * hA < clear) return false;
  }
  const corner = pad([O, O], clear);
  for (const c of curves) {
    for (const [m, n] of translatesNear(bbox(c), corner, ctx)) {
      if (closestParam(translate(c, shiftOf(ctx, m, n)), O).dist < clear) return false;
    }
  }
  return true;
}

export function makeDomain(g: Geometry, resolved: Resolved[]): Domain {
  const ctx = context(g);
  const solid = resolved.filter(r => !r.guide);
  const pts = specialPoints(solid, ctx);
  const closedLines = solid.filter(r => r.closed && r.curves[0]?.kind === 'seg').map(r => r.curves[0] as Seg);
  const curves = solid.flatMap(r => r.curves);
  const { a, b } = ctx;
  for (let k = 0; k <= O_RETRIES; k++) {
    const fa = O_FRAC[0] + k * O_STEP[0], fb = O_FRAC[1] + k * O_STEP[1];
    const O: Vec2 = [fa * a[0] + fb * b[0], fa * a[1] + fb * b[1]];
    if (offsetClear(O, pts, closedLines, curves, ctx)) {
      return { O, A: ctx.A, B: ctx.B, tolMm: ctx.tolMm, flatMm: FLAT_REL * ctx.minCellMm, minCellMm: ctx.minCellMm };
    }
  }
  throw new GeometryError('domain-degenerate', `no offset keeps F's sides clear after ${O_RETRIES} retries`);
}

// ---------------------------------------------------------------------------------------------
// Clipping

interface Frame { O: Vec2; A: Vec2; B: Vec2; det: number; tolMm: number; sides: Seg[]; box: Box }

function frame(d: Domain): Frame {
  const { O, A, B } = d;
  const OA = add(O, A), OB = add(O, B), OAB = add(OA, B);
  const xs = [O[0], OA[0], OB[0], OAB[0]], ys = [O[1], OA[1], OB[1], OAB[1]];
  const sides: Seg[] = [
    { kind: 'seg', a: O, b: OA }, { kind: 'seg', a: OB, b: OAB },
    { kind: 'seg', a: O, b: OB }, { kind: 'seg', a: OA, b: OAB },
  ];
  const box = pad([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], BOX_PAD * d.tolMm);
  return { O, A, B, det: cross(A, B), tolMm: d.tolMm, sides, box };
}

const affine = (F: Frame, p: Vec2): Vec2 => {
  const r = sub(p, F.O);
  return [cross(r, F.B) / F.det, cross(F.A, r) / F.det];
};
const strictlyInside = (F: Frame, p: Vec2): boolean => {
  const [al, be] = affine(F, p);
  return al > 0 && al < 1 && be > 0 && be < 1;
};

/** The part of segment s inside F; `infinite` clips the whole carrier line instead (periodic lines). */
function clipSeg(F: Frame, s: Seg, infinite: boolean): Seg | null {
  const p0 = affine(F, s.a), p1 = affine(F, s.b);
  let lo = infinite ? -Infinity : 0, hi = infinite ? Infinity : 1;
  for (let k = 0; k < 2; k++) {
    const x0 = p0[k], dx = p1[k] - p0[k];
    if (dx === 0) {
      if (!(x0 > 0 && x0 < 1)) return null;
      continue;
    }
    let t1 = -x0 / dx, t2 = (1 - x0) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    lo = Math.max(lo, t1);
    hi = Math.min(hi, t2);
  }
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi) || (hi - lo) * length(s) <= F.tolMm) return null;
  return { kind: 'seg', a: pointAt(s, lo), b: pointAt(s, hi) };
}

/** The parts of arc c inside F, split only at side hits. A full circle with no side hits inside F is a closed loop. */
function clipArc(F: Frame, c: Arc): { curve: Curve; closedLoop: boolean }[] {
  const full = isFullArc(c);
  const ts: number[] = [];
  for (const side of F.sides) for (const h of intersect(c, side, F.tolMm)) ts.push(full ? c.t0 + modTau(h.tp - c.t0) : h.tp);
  if (ts.length === 0) return strictlyInside(F, pointAt(c, (c.t0 + c.t1) / 2)) ? [{ curve: c, closedLoop: full }] : [];
  const pt = paramTol(c, F.tolMm);
  const cuts: number[] = [];
  for (const t of ts.sort((x, y) => x - y)) if (cuts.length === 0 || t - cuts[cuts.length - 1] > pt) cuts.push(t);
  if (full && cuts.length > 1 && cuts[0] + TAU - cuts[cuts.length - 1] <= pt) cuts.pop();
  return split(c, cuts)
    .filter(p => p.kind === 'arc' && length(p) > F.tolMm && strictlyInside(F, pointAt(p, (p.t0 + p.t1) / 2)))
    .map(curve => ({ curve, closedLoop: false }));
}

function clipStroke(F: Frame, R: Resolved): { curve: Curve; closedLoop: boolean }[] {
  const out: { curve: Curve; closedLoop: boolean }[] = [];
  const near = (p: Vec2, q: Vec2): boolean => dist(p, q) <= SIDE_CLEAR * F.tolMm;
  for (const c of R.curves) {
    const periodicLine = R.closed && c.kind === 'seg';
    const chords: Seg[] = [];
    for (const [m, n] of translatesNear(bbox(c), F.box, F)) {
      const cT = translate(c, shiftOf(F, m, n));
      if (cT.kind === 'arc') { out.push(...clipArc(F, cT)); continue; }
      const piece = clipSeg(F, cT, periodicLine);
      if (!piece) continue;
      // Translates along a periodic line's own direction give the same chord: keep one.
      if (periodicLine && chords.some(k => near(k.a, piece.a) && near(k.b, piece.b))) continue;
      chords.push(piece);
      out.push({ curve: piece, closedLoop: false });
    }
  }
  return out;
}

/**
 * Resolve, erase and clip: the pieces of every non-guide stroke inside F. Guides are not clipped
 * (nothing consumes clipped guides; the arrangement exposes them unclipped, from `resolved`).
 */
export function instantiate(g: Geometry): { domain: Domain; resolved: Resolved[]; pieces: Piece[]; notices: string[] } {
  const { resolved, notices } = resolveStrokes(g);
  const domain = makeDomain(g, resolved);
  const F = frame(domain);
  const pieces: Piece[] = [];
  for (const R of resolved) {
    if (R.guide) continue;
    for (const p of clipStroke(F, R)) pieces.push({ curve: p.curve, stroke: R.stroke, strokeIndex: R.strokeIndex, closedLoop: p.closedLoop });
  }
  return { domain, resolved, pieces, notices };
}
