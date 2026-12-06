// Curve primitives (segments and canonical CCW arcs) and tolerance-consistent intersections.
//
// Conventions
// - Seg parameter t ∈ [0, 1]; Arc parameter t is the angle in radians within [t0, t1],
//   t0 < t1 ≤ t0 + 2π. Arcs are always stored CCW; traversal direction lives in `reversed` flags.
// - Every tolerance derives from the `tolMm` argument. A distance tolerance is converted to
//   parameter space as tolMm / length (seg) or tolMm / r (arc), and a hit within that slack of a
//   curve end is clamped to the exact end parameter.
// - Full circles. An arc is full when t1 − t0 ≥ 2π·(1 − 1e-12) (a dimensionless test: t0 + 2π
//   does not always round back to a span of exactly 2π). A full circle has no real endpoints:
//   - its seam t0 ≡ t1 is never an endpoint for endpoint-proximity checks, and hits near the seam
//     are reported at t0;
//   - its end point is always computed from t0, so pointAt(t1) === pointAt(t0) bit for bit, rings
//     close exactly and greenArea is exactly the disk term ½r²·2π;
//   - split(full, ts) with k distinct cut angles (wrapped into the window) gives k pieces, the
//     last wrapping as [t_k, t_1 + 2π]; with k = 1 it returns one full arc re-based to [t, t + 2π]
//     (a loop with one vertex at its t0);
//   - an overlap interval on a full circle may run past t1 (start in [t0, t1), end ≤ start + 2π),
//     so overlaps involving a full circle never break at its seam.
// - pointAt evaluates cos/sin at the angle reduced exactly (fmod) into [0, 2π), so angles that
//   differ by an exact multiple of the float 2π give bit-identical points. split uses this to make
//   the wrap piece's end bit-identical to the first piece's start.
// - Curves shorter than tolMm (or arcs with r ≤ tolMm) are point-like: they only produce hits
//   when their start point is within tolMm of the other curve, and never overlap.

import { orient2d } from 'robust-predicates';
import type { Vec2 } from './types';

export type Seg = { kind: 'seg'; a: Vec2; b: Vec2 }; // t ∈ [0,1]
export type Arc = { kind: 'arc'; c: Vec2; r: number; t0: number; t1: number }; // canonical CCW, t0 < t1 ≤ t0 + 2π
export type Curve = Seg | Arc;
export interface Hit { pt: Vec2; tp: number; tq: number }
export interface OverlapInterval { p: [number, number]; q: [number, number] }

const TAU = 2 * Math.PI;

// ---------------------------------------------------------------------------------------------
// Small vector helpers

const sub = (p: Vec2, q: Vec2): Vec2 => [p[0] - q[0], p[1] - q[1]];
const dot = (p: Vec2, q: Vec2): number => p[0] * q[0] + p[1] * q[1];
const cross = (p: Vec2, q: Vec2): number => p[0] * q[1] - p[1] * q[0];
const dist = (p: Vec2, q: Vec2): number => Math.hypot(p[0] - q[0], p[1] - q[1]);
const midpoint = (p: Vec2, q: Vec2): Vec2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

/** x mod 2π in [0, 2π] (may return exactly 2π through rounding; callers handle it). */
const modTau = (x: number): number => {
  const m = x % TAU;
  return m < 0 ? m + TAU : m;
};

/** Full-circle test, relative so it is robust to t0 + 2π rounding (see header). */
const FULL_REL = 1e-12;
const isFull = (a: Arc): boolean => a.t1 - a.t0 >= TAU * (1 - FULL_REL);

/**
 * Deterministic reduction into [0, 2π] used by pointAt. `t % TAU` is exact (fmod). For two angles
 * u, v = u + k·TAU (exactly, in real arithmetic) the remainders are equal when u and v have the
 * same sign; otherwise the positive one is exactly the negative one + TAU, which is then a
 * representable double, so `m + TAU` reproduces it bit for bit. −0 becomes +0.
 */
const canonicalAngle = (t: number): number => {
  const m = t % TAU;
  return m < 0 ? m + TAU : m + 0;
};

/**
 * Returns [u', v] with u' ≈ u (within a few ulps) and v = u' + TAU exactly in real arithmetic,
 * so canonicalAngle(u') === canonicalAngle(v). Checked with an error-free TwoSum.
 */
function exactWrap(u: number): [number, number] {
  for (let i = 0; i < 16; i++) {
    const v = u + TAU;
    const bv = v - u;
    if (u - (v - bv) + (TAU - bv) === 0) return [u, v];
    u = v - TAU;
  }
  return [u, u + TAU];
}

function checkTol(tolMm: number): void {
  if (!(tolMm > 0) || !Number.isFinite(tolMm)) throw new RangeError(`tolMm must be positive and finite, got ${tolMm}`);
}

// ---------------------------------------------------------------------------------------------
// Basic queries

export function pointAt(c: Curve, t: number): Vec2 {
  if (c.kind === 'seg') {
    if (t === 0) return [c.a[0], c.a[1]];
    if (t === 1) return [c.b[0], c.b[1]];
    return [c.a[0] + t * (c.b[0] - c.a[0]), c.a[1] + t * (c.b[1] - c.a[1])];
  }
  const ang = canonicalAngle(t === c.t1 && isFull(c) ? c.t0 : t); // a full circle closes exactly
  return [c.c[0] + c.r * Math.cos(ang), c.c[1] + c.r * Math.sin(ang)];
}

/** Unit tangent in the direction of traversal. A zero-length segment returns [0, 0]. */
export function tangentAt(c: Curve, t: number, reversed = false): Vec2 {
  const s = reversed ? -1 : 1;
  if (c.kind === 'seg') {
    const d = sub(c.b, c.a);
    const L = Math.hypot(d[0], d[1]);
    if (L === 0) return [0, 0];
    return [(s * d[0]) / L, (s * d[1]) / L];
  }
  return [-s * Math.sin(t), s * Math.cos(t)];
}

export function signedCurvature(c: Curve, reversed = false): number {
  if (c.kind === 'seg') return 0;
  return reversed ? -1 / c.r : 1 / c.r;
}

export function length(c: Curve): number {
  return c.kind === 'seg' ? dist(c.a, c.b) : c.r * (c.t1 - c.t0);
}

export function translate(c: Curve, v: Vec2): Curve {
  if (c.kind === 'seg') return { kind: 'seg', a: [c.a[0] + v[0], c.a[1] + v[1]], b: [c.b[0] + v[0], c.b[1] + v[1]] };
  return { kind: 'arc', c: [c.c[0] + v[0], c.c[1] + v[1]], r: c.r, t0: c.t0, t1: c.t1 };
}

export function bbox(c: Curve): [Vec2, Vec2] {
  const p0 = pointAt(c, c.kind === 'seg' ? 0 : c.t0);
  const p1 = pointAt(c, c.kind === 'seg' ? 1 : c.t1);
  let lo: Vec2 = [Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1])];
  let hi: Vec2 = [Math.max(p0[0], p1[0]), Math.max(p0[1], p1[1])];
  if (c.kind === 'arc' && isFull(c)) return [[c.c[0] - c.r, c.c[1] - c.r], [c.c[0] + c.r, c.c[1] + c.r]];
  if (c.kind === 'arc') {
    const q = Math.PI / 2;
    const kEnd = Math.floor(c.t1 / q);
    for (let k = Math.ceil(c.t0 / q); k <= kEnd; k++) {
      // Axis extrema are exact: c ± r.
      const m = ((k % 4) + 4) % 4;
      const p: Vec2 = m === 0 ? [c.c[0] + c.r, c.c[1]] : m === 1 ? [c.c[0], c.c[1] + c.r] : m === 2 ? [c.c[0] - c.r, c.c[1]] : [c.c[0], c.c[1] - c.r];
      lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1])];
      hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1])];
    }
  }
  return [lo, hi];
}

export function closestParam(c: Curve, p: Vec2): { t: number; dist: number } {
  if (c.kind === 'seg') {
    const d = sub(c.b, c.a);
    const L2 = dot(d, d);
    let t = L2 === 0 ? 0 : dot(sub(p, c.a), d) / L2;
    t = t <= 0 ? 0 : t >= 1 ? 1 : t;
    return { t, dist: dist(p, pointAt(c, t)) };
  }
  const v = sub(p, c.c);
  const rho = Math.hypot(v[0], v[1]);
  if (rho === 0) return { t: c.t0, dist: c.r };
  const x = modTau(Math.atan2(v[1], v[0]) - c.t0);
  if (x <= c.t1 - c.t0) return { t: c.t0 + x, dist: Math.abs(rho - c.r) };
  if (isFull(c)) return { t: c.t0, dist: Math.abs(rho - c.r) }; // x within ~1e-12 of 2π: the seam
  const d0 = dist(p, pointAt(c, c.t0));
  const d1 = dist(p, pointAt(c, c.t1));
  return d0 <= d1 ? { t: c.t0, dist: d0 } : { t: c.t1, dist: d1 };
}

/**
 * Splits c at the given parameters (in c's own space). Parameters at or beyond the ends and exact
 * duplicates are ignored. Pieces are returned in parameter order and share bit-identical endpoints.
 *
 * A full circle has no ends: every parameter is wrapped into [t0, t0 + 2π) and counts as a cut.
 * k distinct cuts give k pieces, the last wrapping as [t_k, t_1 + 2π]; k = 1 gives one full arc
 * re-based to [t_1, t_1 + 2π].
 */
export function split(c: Curve, ts: number[]): Curve[] {
  if (c.kind === 'arc' && isFull(c)) return splitFull(c, ts);
  const lo = c.kind === 'seg' ? 0 : c.t0;
  const hi = c.kind === 'seg' ? 1 : c.t1;
  const inner = ts.filter(t => t > lo && t < hi).sort((x, y) => x - y).filter((t, i, s) => i === 0 || t !== s[i - 1]);
  if (inner.length === 0) return [c];
  const cuts = [lo, ...inner, hi];
  const out: Curve[] = [];
  if (c.kind === 'seg') {
    const pts = cuts.map(t => pointAt(c, t));
    for (let i = 0; i + 1 < pts.length; i++) out.push({ kind: 'seg', a: pts[i], b: pts[i + 1] });
  } else {
    for (let i = 0; i + 1 < cuts.length; i++) out.push({ kind: 'arc', c: [c.c[0], c.c[1]], r: c.r, t0: cuts[i], t1: cuts[i + 1] });
  }
  return out;
}

function splitFull(c: Arc, ts: number[]): Curve[] {
  const xs = ts
    .filter(Number.isFinite)
    .map(t => { const x = modTau(t - c.t0); return x >= TAU ? 0 : x; })
    .sort((x, y) => x - y)
    .filter((x, i, s) => i === 0 || x !== s[i - 1]);
  if (xs.length === 0) return [c];
  const cuts = xs.map(x => (x === 0 ? c.t0 : c.t0 + x));
  const arc = (t0: number, t1: number): Arc => ({ kind: 'arc', c: [c.c[0], c.c[1]], r: c.r, t0, t1 });
  if (cuts.length === 1) return [arc(cuts[0], cuts[0] + TAU)];
  // The wrap piece ends at first + 2π exactly, so pointAt gives the first piece's start bit for bit.
  const [first, wrapEnd] = exactWrap(cuts[0]);
  cuts[0] = first;
  const out: Curve[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) if (cuts[i] < cuts[i + 1]) out.push(arc(cuts[i], cuts[i + 1]));
  out.push(arc(cuts[cuts.length - 1], wrapEnd));
  return out;
}

/**
 * Polyline approximation including both exact endpoints. Arcs use the sagitta bound
 * r(1 − cos(δ/2)) ≤ maxErrMm per step, and never step more than a quarter turn so even a coarse
 * tolerance yields a usable ring.
 */
export function flatten(c: Curve, maxErrMm: number): Vec2[] {
  if (!(maxErrMm > 0) || !Number.isFinite(maxErrMm)) throw new RangeError(`maxErrMm must be positive and finite, got ${maxErrMm}`);
  if (c.kind === 'seg') return [pointAt(c, 0), pointAt(c, 1)];
  const span = c.t1 - c.t0;
  // r(1 − cos(δ/2)) = 2r·sin²(δ/4) ≤ maxErr  ⇔  δ ≤ 4·asin(√(maxErr / 2r)); this form stays
  // accurate when maxErr ≪ r, where 1 − maxErr/r would round to 1.
  const step = Math.min(4 * Math.asin(Math.min(1, Math.sqrt(maxErrMm / (2 * c.r)))), Math.PI / 2);
  const n = step > 0 ? Math.max(1, Math.ceil(span / step)) : 1;
  const pts: Vec2[] = [];
  for (let k = 0; k <= n; k++) pts.push(pointAt(c, k === n ? c.t1 : k === 0 ? c.t0 : c.t0 + (span * k) / n));
  return pts;
}

/**
 * Contribution of traversing c (reversed flips it) to the area integral ½∮(x dy − y dx).
 * Segment: the shoelace term ½(a × b). Arc: the chord's shoelace term plus the circular-segment
 * area ½r²(Δθ − sin Δθ). Exact (to rounding) for a full circle: the chord term vanishes since
 * pointAt(t1) === pointAt(t0).
 */
export function greenArea(c: Curve, reversed: boolean): number {
  let v: number;
  if (c.kind === 'seg') {
    v = 0.5 * cross(c.a, c.b);
  } else {
    const p0 = pointAt(c, c.t0), p1 = pointAt(c, c.t1); // identical for a full circle
    const dth = isFull(c) ? TAU : c.t1 - c.t0;
    v = 0.5 * cross(p0, p1) + 0.5 * c.r * c.r * (dth - Math.sin(dth));
  }
  return reversed ? -v : v;
}

// ---------------------------------------------------------------------------------------------
// Parameter-space tolerance helpers

const startParam = (c: Curve): number => (c.kind === 'seg' ? 0 : c.t0);
const endParam = (c: Curve): number => (c.kind === 'seg' ? 1 : c.t1);
const isEndParam = (c: Curve, t: number): boolean => t === startParam(c) || t === endParam(c);

/** tolMm converted to c's parameter space. */
const slackOf = (c: Curve, tolMm: number): number => (c.kind === 'seg' ? tolMm / length(c) : tolMm / c.r);

/** Accepts a segment parameter within slack of [0,1], clamping near-end values to the end. */
function snapSeg(t: number, s: number): number | null {
  if (!(t >= -s && t <= 1 + s)) return null;
  const n0 = t <= s, n1 = t >= 1 - s;
  if (n0 && n1) return t < 0.5 ? 0 : 1;
  return n0 ? 0 : n1 ? 1 : t;
}

/**
 * Maps an absolute angle into the arc's [t0, t1] window, accepting angles within slack s of the
 * window and clamping near-end values to the end. A full circle reports its seam at t0.
 */
function snapArc(a: Arc, phi: number, s: number): number | null {
  const span = a.t1 - a.t0;
  const x = modTau(phi - a.t0);
  if (isFull(a)) return x <= s || TAU - x <= s || x > span ? a.t0 : a.t0 + x;
  let t: number;
  if (x <= span) {
    t = a.t0 + x;
  } else {
    const dEnd = x - span, dStart = TAU - x;
    if (Math.min(dEnd, dStart) > s) return null;
    return dStart <= dEnd ? a.t0 : a.t1;
  }
  const d0 = t - a.t0, d1 = a.t1 - t;
  if (d0 <= s && d1 <= s) return d0 <= d1 ? a.t0 : a.t1;
  return d0 <= s ? a.t0 : d1 <= s ? a.t1 : t;
}

/** Snaps an arbitrary parameter (already in c's space) to c's ends within slack. */
const snapParam = (c: Curve, t: number, s: number): number | null =>
  c.kind === 'seg' ? snapSeg(t, s) : snapArc(c, t, s);

/** The reported point: an exact curve end when either parameter is one, else the midpoint. */
function hitPoint(p: Curve, q: Curve, tp: number, tq: number): Vec2 {
  if (isEndParam(p, tp)) return pointAt(p, tp);
  if (isEndParam(q, tq)) return pointAt(q, tq);
  return midpoint(pointAt(p, tp), pointAt(q, tq));
}

/**
 * Adds a hit unless one already lies within 2·tolMm; in that case the existing hit adopts any exact
 * end parameter the new one carries. Distinct genuine intersections of two non-overlapping curves
 * are far further apart than 2·tolMm (two crossings of a line and a circle at the tangency
 * threshold are ≈ 2√(2r·tolMm) apart), so this only merges reports of one event.
 */
function addHit(hits: Hit[], p: Curve, q: Curve, tp: number, tq: number, tolMm: number): void {
  const pt = hitPoint(p, q, tp, tq);
  for (const h of hits) {
    if (dist(h.pt, pt) <= 2 * tolMm) {
      if (isEndParam(p, tp) && !isEndParam(p, h.tp)) h.tp = tp;
      if (isEndParam(q, tq) && !isEndParam(q, h.tq)) h.tq = tq;
      h.pt = hitPoint(p, q, h.tp, h.tq);
      return;
    }
  }
  hits.push({ pt, tp, tq });
}

/** Real endpoints of c (a full circle has none). */
function endpointParams(c: Curve): number[] {
  if (c.kind === 'seg') return [0, 1];
  return isFull(c) ? [] : [c.t0, c.t1];
}

/** Endpoint-to-curve proximity hits, both ways (catches float-noisy T-junctions, RF2). */
function endpointHits(hits: Hit[], p: Curve, q: Curve, tolMm: number): void {
  const sp = slackOf(p, tolMm), sq = slackOf(q, tolMm);
  for (const tp of endpointParams(p)) {
    const cp = closestParam(q, pointAt(p, tp));
    if (cp.dist <= tolMm) {
      const tq = snapParam(q, cp.t, sq);
      if (tq !== null) addHit(hits, p, q, tp, tq, tolMm);
    }
  }
  for (const tq of endpointParams(q)) {
    const cp = closestParam(p, pointAt(q, tq));
    if (cp.dist <= tolMm) {
      const tp = snapParam(p, cp.t, sp);
      if (tp !== null) addHit(hits, p, q, tp, tq, tolMm);
    }
  }
}

const isDegenerate = (c: Curve, tolMm: number): boolean => length(c) <= tolMm || (c.kind === 'arc' && c.r <= tolMm);

// ---------------------------------------------------------------------------------------------
// Same-carrier analysis (collinear segments / co-circular arcs)

interface Carrier { overlaps: OverlapInterval[]; touches: { tp: number; tq: number }[] }

/**
 * Collinear within tolMm: every endpoint of either segment that projects within the other's span
 * (± slack) lies within tolMm of the other's line, and at least two such checks were made.
 * Returns null when not collinear.
 */
function segCarrier(p: Seg, q: Seg, tolMm: number): Carrier | null {
  const dp = sub(p.b, p.a), dq = sub(q.b, q.a);
  const Lp2 = dot(dp, dp), Lq2 = dot(dq, dq);
  const Lp = Math.sqrt(Lp2), Lq = Math.sqrt(Lq2);
  const sp = tolMm / Lp, sq = tolMm / Lq;
  const projP = (e: Vec2) => dot(sub(e, p.a), dp) / Lp2;
  const projQ = (e: Vec2) => dot(sub(e, q.a), dq) / Lq2;
  const lineDistP = (e: Vec2) => Math.abs(cross(dp, sub(e, p.a))) / Lp;
  const lineDistQ = (e: Vec2) => Math.abs(cross(dq, sub(e, q.a))) / Lq;
  let checks = 0;
  for (const e of [q.a, q.b]) {
    const t = projP(e);
    if (t >= -sp && t <= 1 + sp) { checks++; if (lineDistP(e) > tolMm) return null; }
  }
  for (const e of [p.a, p.b]) {
    const t = projQ(e);
    if (t >= -sq && t <= 1 + sq) { checks++; if (lineDistQ(e) > tolMm) return null; }
  }
  if (checks < 2) return null;
  const tc = projP(q.a), td = projP(q.b);
  const lo = Math.max(0, Math.min(tc, td)), hi = Math.min(1, Math.max(tc, td));
  const out: Carrier = { overlaps: [], touches: [] };
  if (lo > hi + sp) return out; // collinear but apart
  const mapQ = (t: number) => snapSeg(Math.min(1, Math.max(0, projQ(pointAt(p, t)))), sq)!;
  if ((hi - lo) * Lp > tolMm) {
    const plo = snapSeg(lo, sp)!, phi = snapSeg(hi, sp)!;
    out.overlaps.push({ p: [plo, phi], q: [mapQ(plo), mapQ(phi)] });
  } else {
    const tp = snapSeg(Math.min(1, Math.max(0, (lo + hi) / 2)), sp)!;
    out.touches.push({ tp, tq: mapQ(tp) });
  }
  return out;
}

/**
 * Co-circular within tolMm (|c1 − c2| + |r1 − r2| ≤ tolMm, so every point of one circle is within
 * tolMm of the other). The common angular set of two windows on one circle has at most two
 * components; each is an overlap (arc length > tolMm) or a touch. Touches adjacent (within slack)
 * to an overlap are its endpoints and are dropped. When either arc is a full circle the common set
 * is one interval (see overlap()). Returns null when not co-circular.
 */
function arcCarrier(p: Arc, q: Arc, tolMm: number): Carrier | null {
  if (dist(p.c, q.c) + Math.abs(p.r - q.r) > tolMm) return null;
  const s = tolMm / p.r, sq = tolMm / q.r;
  const Lp = p.t1 - p.t0, Lq = q.t1 - q.t0;
  if (isFull(p) || isFull(q)) {
    // The common set is the whole circle or the non-full arc's whole window: one interval, never
    // broken at a full circle's seam. On a full circle it starts in [t0, t1) and may end past t1.
    const startOn = (full: Arc, slack: number, phi: number) => {
      const x = modTau(phi - full.t0);
      return x <= slack || TAU - x <= slack ? full.t0 : full.t0 + x;
    };
    if (isFull(p) && isFull(q)) {
      const qs = startOn(q, sq, p.t0);
      return { overlaps: [{ p: [p.t0, p.t1], q: [qs, qs === q.t0 ? q.t1 : qs + TAU] }], touches: [] };
    }
    if (isFull(q)) {
      const qs = startOn(q, sq, p.t0);
      return { overlaps: [{ p: [p.t0, p.t1], q: [qs, qs + Lp] }], touches: [] };
    }
    const ps = startOn(p, s, q.t0);
    return { overlaps: [{ p: [ps, ps + Lq], q: [q.t0, q.t1] }], touches: [] };
  }
  const q0 = modTau(q.t0 - p.t0); // q's start relative to p.t0
  // Components in p-relative angle α ∈ [0, Lp]; q param = q.t0 + α − shift.
  const comps: { lo: number; hi: number; shift: number }[] = [];
  for (const shift of [q0, q0 - TAU]) {
    const lo = Math.max(0, shift), hi = Math.min(Lp, shift + Lq);
    if (lo <= hi + s) comps.push({ lo, hi: Math.max(lo, hi), shift });
  }
  const out: Carrier = { overlaps: [], touches: [] };
  const toP = (alpha: number) => snapParam(p, p.t0 + alpha, s) ?? p.t0 + alpha;
  const toQ = (alpha: number, shift: number) => {
    const t = q.t0 + (alpha - shift);
    if (Math.abs(t - q.t0) <= sq) return q.t0;
    if (Math.abs(t - q.t1) <= sq) return q.t1;
    return t;
  };
  const toPInterval = (alpha: number) => {
    const t = p.t0 + alpha;
    if (Math.abs(t - p.t0) <= s) return p.t0;
    if (Math.abs(t - p.t1) <= s) return p.t1;
    return t;
  };
  const ov = comps.filter(k => (k.hi - k.lo) * p.r > tolMm);
  for (const k of ov) out.overlaps.push({ p: [toPInterval(k.lo), toPInterval(k.hi)], q: [toQ(k.lo, k.shift), toQ(k.hi, k.shift)] });
  out.overlaps.sort((x, y) => x.p[0] - y.p[0]);
  const angDist = (x: number, y: number) => { const d = modTau(x - y); return Math.min(d, TAU - d); };
  for (const k of comps) {
    if ((k.hi - k.lo) * p.r > tolMm) continue;
    const m = (k.lo + k.hi) / 2;
    if (ov.some(o => angDist(m, o.lo) <= s || angDist(m, o.hi) <= s)) continue;
    const tp = toP(m);
    const tq = snapArc(q, q.t0 + (m - k.shift), sq);
    if (tq === null) continue;
    if (out.touches.some(h => angDist(h.tp, tp) <= s)) continue;
    out.touches.push({ tp, tq });
  }
  return out;
}

function carrier(p: Curve, q: Curve, tolMm: number): Carrier | null {
  if (p.kind === 'seg' && q.kind === 'seg') return segCarrier(p, q, tolMm);
  if (p.kind === 'arc' && q.kind === 'arc') return arcCarrier(p, q, tolMm);
  return null; // a segment and an arc of radius ≫ tolMm never share a carrier
}

// ---------------------------------------------------------------------------------------------
// General-position closed forms

function segSegCrossing(hits: Hit[], p: Seg, q: Seg, tolMm: number): void {
  const o1 = orient2d(p.a[0], p.a[1], p.b[0], p.b[1], q.a[0], q.a[1]);
  const o2 = orient2d(p.a[0], p.a[1], p.b[0], p.b[1], q.b[0], q.b[1]);
  const o3 = orient2d(q.a[0], q.a[1], q.b[0], q.b[1], p.a[0], p.a[1]);
  const o4 = orient2d(q.a[0], q.a[1], q.b[0], q.b[1], p.b[0], p.b[1]);
  if (!((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0))) return;
  if (!((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return;
  const r = sub(p.b, p.a), s = sub(q.b, q.a), ca = sub(q.a, p.a);
  const den = cross(r, s);
  if (den === 0) return;
  const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
  const tp = snapSeg(clamp01(cross(ca, s) / den), slackOf(p, tolMm));
  const tq = snapSeg(clamp01(cross(ca, r) / den), slackOf(q, tolMm));
  if (tp !== null && tq !== null) addHit(hits, p, q, tp, tq, tolMm);
}

/** Line–circle closed form; tangency when |dist(line, c) − r| < tolMm. */
function segArcClosedForm(hits: Hit[], p: Seg, q: Arc, tolMm: number): void {
  const d = sub(p.b, p.a);
  const L = Math.hypot(d[0], d[1]);
  const u: Vec2 = [d[0] / L, d[1] / L];
  const ca = sub(q.c, p.a);
  const along = dot(ca, u); // foot of the centre on the line, as distance from a
  const h = Math.abs(cross(u, ca)); // centre-to-line distance
  const sp = tolMm / L, sq = tolMm / q.r;
  const at = (x: number) => { // x = distance along the line from a
    const tp = snapSeg(x / L, sp);
    if (tp === null) return;
    const P: Vec2 = [p.a[0] + u[0] * x, p.a[1] + u[1] * x];
    const tq = snapArc(q, Math.atan2(P[1] - q.c[1], P[0] - q.c[0]), sq);
    if (tq !== null) addHit(hits, p, q, tp, tq, tolMm);
  };
  if (Math.abs(h - q.r) < tolMm) { at(along); return; }
  if (h > q.r) return;
  const w = Math.sqrt((q.r - h) * (q.r + h));
  at(along - w);
  at(along + w);
}

/** Circle–circle closed form; tangency when |d − (r1 + r2)| or |d − |r1 − r2|| < tolMm. */
function arcArcClosedForm(hits: Hit[], p: Arc, q: Arc, tolMm: number): void {
  const e = sub(q.c, p.c);
  const d = Math.hypot(e[0], e[1]);
  if (d === 0) return; // concentric, not co-circular: disjoint
  const base = Math.atan2(e[1], e[0]);
  const sp = tolMm / p.r, sq = tolMm / q.r;
  const at = (phiP: number, phiQ: number) => {
    const tp = snapArc(p, phiP, sp), tq = snapArc(q, phiQ, sq);
    if (tp !== null && tq !== null) addHit(hits, p, q, tp, tq, tolMm);
  };
  if (Math.abs(d - (p.r + q.r)) < tolMm) { at(base, base + Math.PI); return; }
  if (Math.abs(d - Math.abs(p.r - q.r)) < tolMm) {
    const phi = p.r >= q.r ? base : base + Math.PI;
    at(phi, phi);
    return;
  }
  if (d > p.r + q.r || d < Math.abs(p.r - q.r)) return;
  const a = (d * d + p.r * p.r - q.r * q.r) / (2 * d); // distance from p.c to the radical line
  const h = Math.sqrt(Math.max(0, (p.r - a) * (p.r + a)));
  const angP = Math.atan2(h, a), angQ = Math.atan2(h, a - d);
  at(base + angP, base + angQ);
  at(base - angP, base - angQ);
}

// ---------------------------------------------------------------------------------------------
// Public intersection API

function swapHits(hs: Hit[]): Hit[] {
  return hs.map(h => ({ pt: h.pt, tp: h.tq, tq: h.tp }));
}

/**
 * Isolated intersection points of p and q, sorted by tp, at most one per event (merged within
 * 2·tolMm, exact end parameters preferred).
 *
 * Overlap handling: when p and q share a carrier (collinear / co-circular within tolMm), the
 * result contains only isolated touches. Points on an overlap interval — its endpoints included —
 * are never returned; callers (Task 5) take overlap endpoints from `overlap()`.
 */
export function intersect(p: Curve, q: Curve, tolMm: number): Hit[] {
  checkTol(tolMm);
  if (p.kind === 'arc' && q.kind === 'seg') return swapHits(intersect(q, p, tolMm));
  const hits: Hit[] = [];
  const dp = isDegenerate(p, tolMm), dq = isDegenerate(q, tolMm);
  if (dp || dq) {
    if (dp && dq) {
      if (dist(pointAt(p, startParam(p)), pointAt(q, startParam(q))) <= tolMm) hits.push({ pt: pointAt(p, startParam(p)), tp: startParam(p), tq: startParam(q) });
      return hits;
    }
    const [pt, other, swap] = dp ? [p, q, false] : [q, p, true];
    const e = pointAt(pt, startParam(pt));
    const cp = closestParam(other, e);
    if (cp.dist > tolMm) return hits;
    const to = snapParam(other, cp.t, slackOf(other, tolMm));
    if (to === null) return hits;
    const h: Hit = swap ? { pt: e, tp: to, tq: startParam(pt) } : { pt: e, tp: startParam(pt), tq: to };
    return [h];
  }
  const car = carrier(p, q, tolMm);
  if (car) {
    for (const t of car.touches) addHit(hits, p, q, t.tp, t.tq, tolMm);
  } else {
    endpointHits(hits, p, q, tolMm);
    if (p.kind === 'seg' && q.kind === 'seg') segSegCrossing(hits, p, q, tolMm);
    else if (p.kind === 'seg' && q.kind === 'arc') segArcClosedForm(hits, p, q, tolMm);
    else if (p.kind === 'arc' && q.kind === 'arc') arcArcClosedForm(hits, p, q, tolMm);
  }
  return hits.sort((x, y) => x.tp - y.tp || x.tq - y.tq);
}

/**
 * Overlap intervals of collinear segments or co-circular arcs (0..2 intervals, sorted by p),
 * each in the curve's own parameter space. Intervals of length ≤ tolMm are touches and are
 * reported by `intersect` instead. For anti-parallel segments the q interval is [hi, lo].
 * With a full circle on either side the result is a single interval that is not broken at the
 * seam: on a full circle it starts in [t0, t1) and may end past t1 (end ≤ start + 2π).
 */
export function overlap(p: Curve, q: Curve, tolMm: number): OverlapInterval[] {
  checkTol(tolMm);
  if (isDegenerate(p, tolMm) || isDegenerate(q, tolMm)) return [];
  return carrier(p, q, tolMm)?.overlaps ?? [];
}
