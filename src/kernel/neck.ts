// Necks (spec §12.6): the shortest double-normal chord of a face, on its exact boundary curves.
//
// A neck is a straight chord p → q between two boundary curves of a face that is perpendicular to
// both curves at its ends, runs into the face at both ends, and crosses no boundary curve in
// between. A chord that leaves p into the face and meets no boundary before q lies inside the face
// all the way, so the "midpoint inside" test is the inward check at the ends plus the crossing test.
//
// Conventions
// - Every boundary curve is one half-edge of the face (already translated into the plane): the face
//   lies on its left. A slit (both halves in the face) is two boundary curves.
// - The double normals of a curve pair are exact:
//   - parallel segments (end heights within tolMm of each other): a band of chords over the
//     overlap of their projections, all of the same length; a neck if any one of them is free;
//   - segment–arc: along the perpendicular from the centre to the segment's line (two chords);
//   - arc–arc: along the line of centres (four chords);
//   - concentric arcs (centres within tolMm): a family of radial chords of one length at every
//     angle the two arcs share, on the same side of the centre (|r1 − r2|) or through it (r1 + r2,
//     angles of the second arc shifted by π); a neck if any angle is free. The free angles are found
//     exactly, from the polar-angle ranges the blockers cover in the chords' annulus (or disc).
// - Ends lie in the open interior of their curves: at least tolMm (along the curve) from an end
//   that is a real vertex. An end that is not a real vertex (a pass-through split on F's side, a
//   smooth join) may be reached, and overshot by up to tolMm, since the next piece continues it.
// - A chord must be longer than tolMm. Blockers (every boundary curve, plus the caps where an
//   unwrapped instance set stops) block a chord where they meet it more than tolMm from its ends.
//   A family (band or radial) is a neck when the blockers' coverage of its positions leaves a gap:
//   an x-range per blocker piece for a band, a polar-angle range per blocker piece for a radial
//   family. Nothing is sampled.

import { bbox, closestParam, type Curve } from './curves';
import type { Vec2 } from './types';

/** A boundary curve of the face: the face lies to the left of c traversed (reversed if `rev`). */
export interface Bound { c: Curve; rev: boolean; realStart: boolean; realEnd: boolean }

const TAU = 2 * Math.PI;
const FULL_REL = 1e-12; // same full-circle test as curves.ts

const sub = (p: Vec2, q: Vec2): Vec2 => [p[0] - q[0], p[1] - q[1]];
const dot = (p: Vec2, q: Vec2): number => p[0] * q[0] + p[1] * q[1];
const modTau = (x: number): number => { const m = x % TAU; return m < 0 ? m + TAU : m; };
const isFull = (c: Curve): boolean => c.kind === 'arc' && c.t1 - c.t0 >= TAU * (1 - FULL_REL);

type Box = [Vec2, Vec2];
const boxGap = (a: Box, b: Box): number => Math.hypot(
  Math.max(0, a[0][0] - b[1][0], b[0][0] - a[1][0]),
  Math.max(0, a[0][1] - b[1][1], b[0][1] - a[1][1]),
);

/**
 * Where p (on c's carrier) falls along c: signed distances from c's start and to its end, along the
 * curve (negative outside, measured to the nearer end), and the unit inward normal (face side) there.
 */
function at(b: Bound, p: Vec2): { s: number; e: number; inward: Vec2 } {
  const c = b.c;
  if (c.kind === 'seg') {
    const d = sub(c.b, c.a), L = Math.hypot(d[0], d[1]);
    const u: Vec2 = [d[0] / L, d[1] / L];
    const s = dot(sub(p, c.a), u);
    const left: Vec2 = b.rev ? [u[1], -u[0]] : [-u[1], u[0]];
    return { s, e: L - s, inward: left };
  }
  const v = sub(p, c.c), th = Math.atan2(v[1], v[0]);
  const radial: Vec2 = [Math.cos(th), Math.sin(th)];
  const inward: Vec2 = b.rev ? radial : [-radial[0], -radial[1]]; // CCW: the centre is on the left
  if (isFull(c)) {
    const d = modTau(th - c.t0);
    return { s: c.r * d, e: c.r * (TAU - d), inward };
  }
  const span = c.t1 - c.t0, d = modTau(th - c.t0);
  if (d <= span) return { s: c.r * d, e: c.r * (span - d), inward };
  // Outside the arc: report the overshoot at the nearer end, the other end as far away.
  return d - span < TAU - d ? { s: c.r * d, e: -c.r * (d - span), inward } : { s: -c.r * (TAU - d), e: c.r * span, inward };
}

const endOk = (b: Bound, s: number, e: number, tol: number): boolean =>
  s >= (b.realStart ? tol : -tol) && e >= (b.realEnd ? tol : -tol);

/** A band of parallel chords: from o + x·u to o + x·u + len·n for x ∈ [lo, hi] (a single chord when lo = hi). */
interface Band { kind: 'band'; len: number; o: Vec2; u: Vec2; n: Vec2; lo: number; hi: number }
/**
 * A family of radial chords about c, for angles θ ∈ [lo, hi] (hi − lo ≤ 2π): from radius r1 at θ
 * to radius r2 at θ (same side), or through c to radius r2 at θ + π (`through`).
 */
interface Radial { kind: 'radial'; len: number; c: Vec2; r1: number; r2: number; through: boolean; lo: number; hi: number }
type Cand = Band | Radial;

/** The chord p → q, if it is a neck candidate: long enough, interior ends, into the face at both ends. */
function chord(b1: Bound, p: Vec2, b2: Bound, q: Vec2, tol: number, cap: number): Cand | null {
  const d = sub(q, p), len = Math.hypot(d[0], d[1]);
  if (!(len > tol) || !(len < cap)) return null;
  const n: Vec2 = [d[0] / len, d[1] / len];
  const a1 = at(b1, p), a2 = at(b2, q);
  if (!endOk(b1, a1.s, a1.e, tol) || !endOk(b2, a2.s, a2.e, tol)) return null;
  if (!(dot(n, a1.inward) > 0.5) || !(-dot(n, a2.inward) > 0.5)) return null;
  return { kind: 'band', len, o: p, u: [n[1], -n[0]], n, lo: 0, hi: 0 };
}

/** The angles of arc b open to a chord end, as a circular interval [start, start + width]. */
function arcWindow(b: Bound, tol: number): [number, number] | null {
  const c = b.c as Extract<Curve, { kind: 'arc' }>;
  if (isFull(c) && !b.realStart && !b.realEnd) return [c.t0, TAU];
  const span = isFull(c) ? TAU : c.t1 - c.t0;
  const ms = (b.realStart ? tol : -tol) / c.r, me = (b.realEnd ? tol : -tol) / c.r;
  const w = Math.min(TAU, span - ms - me);
  return w >= 0 ? [c.t0 + ms, w] : null;
}

/** Circular intervals [s1, s1 + w1] ∩ [s2, s2 + w2], as absolute [lo, hi] with s1 ≤ lo ≤ hi ≤ s1 + w1. */
function arcMeet([s1, w1]: [number, number], [s2, w2]: [number, number]): [number, number][] {
  const out: [number, number][] = [];
  const x = modTau(s2 - s1);
  for (const sh of [0, -TAU]) {
    const lo = Math.max(0, x + sh), hi = Math.min(w1, x + sh + w2);
    if (hi >= lo) out.push([s1 + lo, s1 + hi]);
  }
  return out;
}

function pairCands(b1: Bound, b2: Bound, tol: number, cap: number, out: Cand[]): void {
  const c1 = b1.c, c2 = b2.c;
  const push = (k: Cand | null) => { if (k) out.push(k); };
  if (c1.kind === 'seg' && c2.kind === 'seg') {
    const d = sub(c1.b, c1.a), L = Math.hypot(d[0], d[1]);
    if (!(L > 0)) return;
    const u: Vec2 = [d[0] / L, d[1] / L], nl: Vec2 = [-u[1], u[0]];
    const ha = dot(sub(c2.a, c1.a), nl), hb = dot(sub(c2.b, c1.a), nl);
    if (Math.abs(ha - hb) > tol) return; // not parallel
    const h = (ha + hb) / 2, len = Math.abs(h);
    if (!(len > tol) || !(len < cap)) return;
    const n: Vec2 = h > 0 ? nl : [-nl[0], -nl[1]];
    // Into the face at both ends (the inward normals are constant along a segment).
    if (!(dot(n, at(b1, c1.a).inward) > 0.5) || !(-dot(n, at(b2, c2.a).inward) > 0.5)) return;
    const m1s = b1.realStart ? tol : -tol, m1e = b1.realEnd ? tol : -tol;
    const m2s = b2.realStart ? tol : -tol, m2e = b2.realEnd ? tol : -tol;
    const xa = dot(sub(c2.a, c1.a), u), xb = dot(sub(c2.b, c1.a), u);
    const [lo2, hi2] = xa <= xb ? [xa + m2s, xb - m2e] : [xb + m2e, xa - m2s];
    const lo = Math.max(m1s, lo2), hi = Math.min(L - m1e, hi2);
    if (hi >= lo) out.push({ kind: 'band', len, o: c1.a, u, n, lo, hi });
    return;
  }
  if (c1.kind === 'seg' || c2.kind === 'seg') {
    const [bs, ba] = c1.kind === 'seg' ? [b1, b2] : [b2, b1];
    const s = bs.c as Extract<Curve, { kind: 'seg' }>, a = ba.c as Extract<Curve, { kind: 'arc' }>;
    const d = sub(s.b, s.a), L = Math.hypot(d[0], d[1]);
    if (!(L > 0)) return;
    const u: Vec2 = [d[0] / L, d[1] / L], nl: Vec2 = [-u[1], u[0]];
    const f: Vec2 = [s.a[0] + dot(sub(a.c, s.a), u) * u[0], s.a[1] + dot(sub(a.c, s.a), u) * u[1]];
    for (const sg of [1, -1]) {
      const pa: Vec2 = [a.c[0] + sg * a.r * nl[0], a.c[1] + sg * a.r * nl[1]];
      push(bs === b1 ? chord(b1, f, b2, pa, tol, cap) : chord(b1, pa, b2, f, tol, cap));
    }
    return;
  }
  const dc = sub(c2.c, c1.c), dist = Math.hypot(dc[0], dc[1]);
  if (dist > tol) {
    const w: Vec2 = [dc[0] / dist, dc[1] / dist];
    for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
      push(chord(b1, [c1.c[0] + s1 * c1.r * w[0], c1.c[1] + s1 * c1.r * w[1]], b2, [c2.c[0] + s2 * c2.r * w[0], c2.c[1] + s2 * c2.r * w[1]], tol, cap));
    }
    return;
  }
  // Concentric: families of radial chords over the angles both arcs offer, same side or through c.
  const w1 = arcWindow(b1, tol), w2 = arcWindow(b2, tol);
  if (!w1 || !w2) return;
  for (const through of [false, true]) {
    const len = through ? c1.r + c2.r : Math.abs(c1.r - c2.r);
    if (!(len > tol) || !(len < cap)) continue;
    const sg = through ? -1 : 1;
    for (const [lo, hi] of arcMeet(w1, through ? [w2[0] + Math.PI, w2[1]] : w2)) {
      // Lengths and the inward checks are the same at every angle of the family: test the middle one.
      const th = (lo + hi) / 2, e: Vec2 = [Math.cos(th), Math.sin(th)];
      const p: Vec2 = [c1.c[0] + c1.r * e[0], c1.c[1] + c1.r * e[1]], q: Vec2 = [c1.c[0] + sg * c2.r * e[0], c1.c[1] + sg * c2.r * e[1]];
      const d = sub(q, p), n: Vec2 = [d[0] / len, d[1] / len];
      if (!(dot(n, at(b1, p).inward) > 0.5) || !(-dot(n, at(b2, q).inward) > 0.5)) continue;
      out.push({ kind: 'radial', len, c: c1.c, r1: c1.r, r2: c2.r, through, lo, hi });
    }
  }
}

/**
 * Polar-angle ranges about c, as circular intervals [start, width], of the parts of curve cv
 * strictly inside the annulus a < ρ < b. Each piece between cuts (annulus crossings, the closest
 * point of a segment, the radial tangents of an arc) has a monotone polar angle.
 */
function polarRanges(cv: Curve, c: Vec2, a: number, b: number, tol: number, out: [number, number][]): void {
  const ang = (p: Vec2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
  const rho = (p: Vec2) => Math.hypot(p[0] - c[0], p[1] - c[1]);
  const piece = (pa: Vec2, pb: Vec2, pm: Vec2, dir: number) => {
    const r = rho(pm);
    if (!(r > a && r < b)) return;
    const ta = ang(pa), tb = ang(pb);
    if (dir === 0) { out.push([ang(pm), 0]); return; } // on a line through c: one direction
    out.push(dir > 0 ? [ta, modTau(tb - ta)] : [tb, modTau(ta - tb)]);
  };
  if (cv.kind === 'seg') {
    const P = sub(cv.a, c), d = sub(cv.b, cv.a), dd = dot(d, d);
    if (!(dd > 0)) return;
    const ts: number[] = [];
    const tc = -dot(P, d) / dd;
    ts.push(tc);
    for (const r of [a, b]) {
      // |P + t d|² = r²
      const B = dot(P, d), C = dot(P, P) - r * r, disc = B * B - dd * C;
      if (disc > 0) { const sq = Math.sqrt(disc); ts.push((-B - sq) / dd, (-B + sq) / dd); }
    }
    const cuts = [0, ...ts.filter(t => t > 0 && t < 1).sort((x, y) => x - y), 1];
    const cr = P[0] * d[1] - P[1] * d[0];
    const dir = Math.abs(cr) / Math.sqrt(dd) <= tol ? 0 : Math.sign(cr);
    const at_ = (t: number): Vec2 => [cv.a[0] + t * d[0], cv.a[1] + t * d[1]];
    for (let i = 0; i + 1 < cuts.length; i++) piece(at_(cuts[i]), at_(cuts[i + 1]), at_((cuts[i] + cuts[i + 1]) / 2), dir);
    return;
  }
  const D = rho(cv.c), span = isFull(cv) ? TAU : cv.t1 - cv.t0;
  if (D <= tol) { if (cv.r > a && cv.r < b) out.push([cv.t0, span]); return; } // concentric: constant ρ
  const psi = ang(cv.c) + Math.PI; // direction from the arc's centre towards c
  const ds: number[] = [];
  const add = (t: number) => { const d = modTau(t - cv.t0); if (d > 0 && d < span) ds.push(d); };
  const solve = (k: number) => { if (k > -1 && k < 1) { const g = Math.acos(k); add(psi + g); add(psi - g); } else if (k === -1 || k === 1) add(psi + Math.acos(k)); };
  // |cb + r e(t) − c|² = D² + r² − 2 r D cos(t − psi) = ρ²; radial tangent where D cos(t − psi) = r.
  for (const r of [a, b]) solve((D * D + cv.r * cv.r - r * r) / (2 * cv.r * D));
  solve(cv.r / D);
  if (ds.length === 0 && span >= TAU && D < cv.r) {
    // A whole circle around c with nothing to cut: inside the annulus everywhere (all angles) or nowhere.
    const r = rho([cv.c[0] + cv.r, cv.c[1]]);
    if (r > a && r < b) out.push([0, TAU]);
    return;
  }
  ds.sort((x, y) => x - y);
  const cut = [0, ...ds, span];
  const pt = (d: number): Vec2 => [cv.c[0] + cv.r * Math.cos(cv.t0 + d), cv.c[1] + cv.r * Math.sin(cv.t0 + d)];
  for (let i = 0; i + 1 < cut.length; i++) {
    const m = (cut[i] + cut[i + 1]) / 2, pm = pt(m), tm = cv.t0 + m;
    const v = sub(pm, c), dir = Math.sign(v[0] * Math.cos(tm) + v[1] * Math.sin(tm)); // cross(v, CCW tangent)
    piece(pt(cut[i]), pt(cut[i + 1]), pm, dir);
  }
}

/** Whether some θ ∈ [lo, hi] (hi − lo ≤ 2π) is covered by none of the circular intervals [start, width]. */
function uncoveredAngle(lo: number, hi: number, rs: [number, number][]): boolean {
  const iv: [number, number][] = [];
  for (const [s, w] of rs) {
    if (w >= TAU) return false;
    const x = modTau(s - lo);
    iv.push([x, x + w], [x - TAU, x + w - TAU]);
  }
  return uncovered(0, hi - lo, iv);
}

/** Whether some chord of the radial family k is free of every blocker. */
function radialFree(k: Radial, bl: Curve[], tol: number): boolean {
  const rs: [number, number][] = [];
  if (!k.through) {
    const a = Math.min(k.r1, k.r2) + tol, b = Math.max(k.r1, k.r2) - tol;
    for (const cv of bl) polarRanges(cv, k.c, a, b, tol, rs);
    return uncoveredAngle(k.lo, k.hi, rs);
  }
  // Through the centre: anything at the centre meets every chord; otherwise the ray at θ out to r1
  // and the ray at θ + π out to r2.
  for (const cv of bl) if (closestParam(cv, k.c).dist <= tol) return false;
  for (const cv of bl) polarRanges(cv, k.c, tol, k.r1 - tol, tol, rs);
  const back: [number, number][] = [];
  for (const cv of bl) polarRanges(cv, k.c, tol, k.r2 - tol, tol, back);
  for (const [s, w] of back) rs.push([s - Math.PI, w]);
  return uncoveredAngle(k.lo, k.hi, rs);
}

/**
 * x-ranges (frame o, u, n) of the parts of c strictly inside the strip ylo < y < yhi: one per
 * connected piece of a segment or of an arc split at its x extremes and strip crossings.
 */
function xRanges(c: Curve, o: Vec2, u: Vec2, n: Vec2, ylo: number, yhi: number, out: [number, number][]): void {
  if (c.kind === 'seg') {
    const x0 = dot(sub(c.a, o), u), y0 = dot(sub(c.a, o), n), x1 = dot(sub(c.b, o), u), y1 = dot(sub(c.b, o), n);
    let t0 = 0, t1 = 1;
    if (y0 === y1) { if (!(y0 > ylo && y0 < yhi)) return; }
    else {
      const ta = (ylo - y0) / (y1 - y0), tb = (yhi - y0) / (y1 - y0);
      t0 = Math.max(0, Math.min(ta, tb)); t1 = Math.min(1, Math.max(ta, tb));
      if (!(t0 < t1)) return;
    }
    const xa = x0 + t0 * (x1 - x0), xb = x0 + t1 * (x1 - x0);
    out.push([Math.min(xa, xb), Math.max(xa, xb)]);
    return;
  }
  const cx = dot(sub(c.c, o), u), cy = dot(sub(c.c, o), n);
  if (cy - c.r >= yhi || cy + c.r <= ylo) return;
  // Frame angle θ' = world angle − phi: x = cx + r cos θ', y = cy + hand·r sin θ', where hand = ±1 is
  // the frame's handedness (a band's n may be either normal of its segment).
  const phi = Math.atan2(u[1], u[0]), hand = u[0] * n[1] - u[1] * n[0] > 0 ? 1 : -1;
  const a0 = c.t0 - phi, span = isFull(c) ? TAU : c.t1 - c.t0;
  const cuts: number[] = [];
  const add = (th: number) => { const d = modTau(th - a0); if (d > 0 && d < span) cuts.push(d); };
  add(0); add(Math.PI); // x extremes
  for (const y of [ylo, yhi]) {
    const sn = (hand * (y - cy)) / c.r;
    if (sn > -1 && sn < 1) { const as = Math.asin(sn); add(as); add(Math.PI - as); }
  }
  cuts.sort((x, y) => x - y);
  const ds = [0, ...cuts, span];
  for (let i = 0; i + 1 < ds.length; i++) {
    const mid = a0 + (ds[i] + ds[i + 1]) / 2, ym = cy + hand * c.r * Math.sin(mid);
    if (!(ym > ylo && ym < yhi)) continue;
    const xa = cx + c.r * Math.cos(a0 + ds[i]), xb = cx + c.r * Math.cos(a0 + ds[i + 1]);
    out.push([Math.min(xa, xb), Math.max(xa, xb)]); // x is monotone between the cuts
  }
}

/** Whether some x ∈ [lo, hi] is covered by none of the closed intervals. */
function uncovered(lo: number, hi: number, iv: [number, number][]): boolean {
  const xs = iv.filter(([a, b]) => b >= lo && a <= hi).sort((p, q) => p[0] - q[0]);
  if (xs.length === 0 || xs[0][0] > lo) return true;
  let reach = xs[0][1];
  for (let i = 1; i < xs.length; i++) { if (xs[i][0] > reach) return true; reach = Math.max(reach, xs[i][1]); }
  return reach < hi;
}

/**
 * Length of the shortest neck with one end on a `base` curve and the other on any of `all`, if
 * shorter than `cap`; otherwise `cap`. `blockers` are every curve bounding the region the chords
 * must stay in.
 */
export function shortestNeck(base: Bound[], all: Bound[], blockers: Curve[], tolMm: number, cap: number): number {
  if (!(cap > tolMm)) return cap;
  const boxOf = new Map<Curve, Box>();
  const box = (c: Curve): Box => { let b = boxOf.get(c); if (!b) { b = bbox(c); boxOf.set(c, b); } return b; };
  const cands: Cand[] = [];
  for (const b1 of base) {
    for (const b2 of all) {
      if (b1 === b2 && b1.c.kind === 'seg') continue;
      if (boxGap(box(b1.c), box(b2.c)) >= cap) continue;
      pairCands(b1, b2, tolMm, cap, cands);
    }
  }
  cands.sort((p, q) => p.len - q.len);
  const bl = blockers.map(c => ({ c, b: box(c) }));
  for (const k of cands) {
    if (k.kind === 'radial') {
      const R = Math.max(k.r1, k.r2);
      const kb: Box = [[k.c[0] - R, k.c[1] - R], [k.c[0] + R, k.c[1] + R]];
      if (radialFree(k, bl.filter(({ b }) => boxGap(b, kb) <= tolMm).map(({ c }) => c), tolMm)) return k.len;
      continue;
    }
    // World box of the band (or chord), to skip far blockers.
    const pts: Vec2[] = [k.lo, k.hi].flatMap(x => {
      const p: Vec2 = [k.o[0] + x * k.u[0], k.o[1] + x * k.u[1]];
      return [p, [p[0] + k.len * k.n[0], p[1] + k.len * k.n[1]] as Vec2];
    });
    const kb: Box = [[Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1]))], [Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))]];
    const iv: [number, number][] = [];
    for (const { c, b } of bl) {
      if (boxGap(b, kb) > tolMm) continue;
      xRanges(c, k.o, k.u, k.n, tolMm, k.len - tolMm, iv);
    }
    if (uncovered(k.lo, k.hi, iv)) return k.len;
  }
  return cap;
}
