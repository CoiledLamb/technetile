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
//   - arc–arc: along the line of centres (four chords); concentric arcs (centres within tolMm)
//     have radial double normals at every common angle: 16 angles across the first arc are tried.
// - Ends lie in the open interior of their curves: at least tolMm (along the curve) from an end
//   that is a real vertex. An end that is not a real vertex (a pass-through split on F's side, a
//   smooth join) may be reached, and overshot by up to tolMm, since the next piece continues it.
// - A chord must be longer than tolMm. Blockers (every boundary curve, plus the caps where an
//   unwrapped instance set stops) block a chord where they meet it more than tolMm from its ends.

import { bbox, type Curve } from './curves';
import type { Vec2 } from './types';

/** A boundary curve of the face: the face lies to the left of c traversed (reversed if `rev`). */
export interface Bound { c: Curve; rev: boolean; realStart: boolean; realEnd: boolean }

const TAU = 2 * Math.PI;
const CONCENTRIC_SAMPLES = 16;

const sub = (p: Vec2, q: Vec2): Vec2 => [p[0] - q[0], p[1] - q[1]];
const dot = (p: Vec2, q: Vec2): number => p[0] * q[0] + p[1] * q[1];
const modTau = (x: number): number => { const m = x % TAU; return m < 0 ? m + TAU : m; };
const isFull = (c: Curve): boolean => c.kind === 'arc' && c.t1 - c.t0 >= TAU * (1 - 1e-12);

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

/** A band of parallel chords: from o + x·u to o + x·u + h·n for x ∈ [lo, hi] (a single chord when lo = hi). */
interface Cand { len: number; o: Vec2; u: Vec2; n: Vec2; lo: number; hi: number }

/** The chord p → q, if it is a neck candidate: long enough, interior ends, into the face at both ends. */
function chord(b1: Bound, p: Vec2, b2: Bound, q: Vec2, tol: number, cap: number): Cand | null {
  const d = sub(q, p), len = Math.hypot(d[0], d[1]);
  if (!(len > tol) || !(len < cap)) return null;
  const n: Vec2 = [d[0] / len, d[1] / len];
  const a1 = at(b1, p), a2 = at(b2, q);
  if (!endOk(b1, a1.s, a1.e, tol) || !endOk(b2, a2.s, a2.e, tol)) return null;
  if (!(dot(n, a1.inward) > 0.5) || !(-dot(n, a2.inward) > 0.5)) return null;
  return { len, o: p, u: [n[1], -n[0]], n, lo: 0, hi: 0 };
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
    if (hi >= lo) out.push({ len, o: c1.a, u, n, lo, hi });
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
  // Concentric: radial chords at common angles, on the same side of the centre or through it.
  const span = isFull(c1) ? TAU : c1.t1 - c1.t0;
  for (let k = 0; k < CONCENTRIC_SAMPLES; k++) {
    const th = c1.t0 + (span * (k + 0.5)) / CONCENTRIC_SAMPLES, e: Vec2 = [Math.cos(th), Math.sin(th)];
    const p: Vec2 = [c1.c[0] + c1.r * e[0], c1.c[1] + c1.r * e[1]];
    for (const sg of [1, -1]) push(chord(b1, p, b2, [c2.c[0] + sg * c2.r * e[0], c2.c[1] + sg * c2.r * e[1]], tol, cap));
  }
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
