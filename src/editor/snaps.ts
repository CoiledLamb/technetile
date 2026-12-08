// Snap candidates around the cursor, from cached data (no worker round trip): the grid snaps of the
// cells near it, plus the intersection snaps the worker computed for F, translated to the period
// copies near it. Every ref returned resolves, as a stroke endpoint, to its point. Pure ES2022.

import {
  gridSnapCandidates, latticeBasis, periodVectors, resolveGridSnap, toLattice,
  type SnapRef, type Stroke, type Vec2,
} from '../kernel/index';
import type { Built } from './kernelClient';
import type { Recipe } from './recipe';

export interface Snap { ref: SnapRef; p: Vec2 } // p in mm, already in the copy the cursor is in

const MAX_GRID_CELLS = 400; // wider than this (very low zoom) offers no grid snaps
const MAX_COPIES = 100;     // likewise for period copies of the intersection snaps
const COINCIDENT_MM = 1e-3; // nearestSnap's default "same point" distance
const NORMALIZE_EPS = 1e-9;

type GRef = Extract<SnapRef, { k: 'g' }>;
let gridCache: { key: string; base: { ref: GRef; p: Vec2 }[] } | null = null;

/** The grid snaps of cell (0,0) with their points, cached per skeleton and density. */
function baseGrid(r: Recipe): { ref: GRef; p: Vec2 }[] {
  const sk = r.geometry.skeleton;
  const key = `${JSON.stringify(sk)}|${r.snapDensity}`;
  if (gridCache?.key === key) return gridCache.base;
  const base = gridSnapCandidates(sk, r.snapDensity, [0, 0]).map(ref => ({ ref, p: resolveGridSnap(sk, ref) }));
  gridCache = { key, base };
  return base;
}

/** The whole-lattice-unit offsets of the period vectors, which the kernel guarantees are integers. */
function periodOffsets(r: Recipe): { dA: [number, number]; dB: [number, number] } {
  const sk = r.geometry.skeleton;
  const { A, B } = periodVectors(sk, r.geometry.repeat);
  const la = toLattice(sk, A), lb = toLattice(sk, B);
  const out: number[] = [];
  for (const x of [la[0], la[1], lb[0], lb[1]]) {
    const n = Math.round(x);
    if (!(Math.abs(x - n) <= 1e-9)) throw new Error(`internal: period lattice offset ${x} is not integral`);
    out.push(n);
  }
  return { dA: [out[0], out[1]], dB: [out[2], out[3]] };
}

export function snapsNear(r: Recipe, built: Built, cursor: Vec2, radiusMm: number, opts?: { gridOnly?: boolean }): Snap[] {
  const sk = r.geometry.skeleton;
  const out: Snap[] = [];
  if (!(radiusMm > 0)) return out;
  const r2 = radiusMm * radiusMm;
  const near = (q: Vec2): boolean => { const dx = q[0] - cursor[0], dy = q[1] - cursor[1]; return dx * dx + dy * dy <= r2; };

  // Grid snaps: cells whose lattice range meets the circle, one cell of margin (a cell's snaps reach
  // up to one lattice unit outside it).
  const { a, b } = latticeBasis(sk);
  const det = Math.abs(a[0] * b[1] - a[1] * b[0]);
  const c = toLattice(sk, cursor);
  const hu = radiusMm * Math.hypot(b[0], b[1]) / det, hv = radiusMm * Math.hypot(a[0], a[1]) / det;
  const i0 = Math.floor(c[0] - hu) - 1, i1 = Math.floor(c[0] + hu) + 1;
  const j0 = Math.floor(c[1] - hv) - 1, j1 = Math.floor(c[1] + hv) + 1;
  if ((i1 - i0 + 1) * (j1 - j0 + 1) <= MAX_GRID_CELLS) {
    const base = baseGrid(r);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const ox = i * a[0] + j * b[0], oy = i * a[1] + j * b[1];
        for (const g of base) {
          const q: Vec2 = [g.p[0] + ox, g.p[1] + oy];
          if (near(q)) out.push({ ref: { k: 'g', i, j, u: g.ref.u, v: g.ref.v }, p: q });
        }
      }
    }
  }
  if (opts?.gridOnly) return out;

  // Intersection snaps: each stands for all its period copies; offer those inside the circle.
  const { A, B } = periodVectors(sk, r.geometry.repeat);
  const pdet = A[0] * B[1] - A[1] * B[0];
  const apdet = Math.abs(pdet);
  const pu = radiusMm * Math.hypot(B[0], B[1]) / apdet, pv = radiusMm * Math.hypot(A[0], A[1]) / apdet;
  if ((2 * pu + 1) * (2 * pv + 1) > MAX_COPIES || built.snaps.length === 0) return out;
  const { dA, dB } = periodOffsets(r);
  const tol = built.arrangement.domain.tolMm;
  const buckets = new Map<string, Vec2[]>(); // dedupe within tol: a window-edge point and its copy both arrive
  const key = (x: number, y: number): string => `${Math.floor(x / tol)},${Math.floor(y / tol)}`;
  const dup = (q: Vec2): boolean => {
    const ix = Math.floor(q[0] / tol), iy = Math.floor(q[1] / tol);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const l = buckets.get(`${ix + di},${iy + dj}`);
      if (l) for (const o of l) if (Math.hypot(q[0] - o[0], q[1] - o[1]) <= tol) return true;
    }
    const k = key(q[0], q[1]);
    const l = buckets.get(k);
    if (l) l.push(q); else buckets.set(k, [q]);
    return false;
  };
  for (const s of built.snaps) {
    if (s.ref.k === 'g') continue;
    const dx = cursor[0] - s.p[0], dy = cursor[1] - s.p[1];
    const u = (dx * B[1] - dy * B[0]) / pdet, v = (A[0] * dy - A[1] * dx) / pdet;
    for (let i = Math.ceil(u - pu); i <= Math.floor(u + pu); i++) {
      for (let j = Math.ceil(v - pv); j <= Math.floor(v + pv); j++) {
        const q: Vec2 = [s.p[0] + i * A[0] + j * B[0], s.p[1] + i * A[1] + j * B[1]];
        if (!near(q) || dup(q)) continue;
        const n = s.ref.near;
        out.push({ ref: { ...s.ref, near: [n[0] + i * dA[0] + j * dB[0], n[1] + i * dA[1] + j * dB[1]] }, p: q });
      }
    }
  }
  return out;
}

const RANK = { g: 0, x: 1, p: 2 } as const; // at one point: a grid snap, then an intersection, then a stroke point

/** The snap nearest the cursor; within tolMm of its point, a grid snap wins, then an intersection snap. */
export function nearestSnap(snaps: Snap[], cursor: Vec2, tolMm: number = COINCIDENT_MM): Snap | null {
  let best: Snap | null = null, bd = Infinity;
  for (const s of snaps) {
    const d = Math.hypot(s.p[0] - cursor[0], s.p[1] - cursor[1]);
    if (d < bd) { bd = d; best = s; }
  }
  if (!best) return null;
  const at = best.p;
  for (const s of snaps) {
    if (RANK[s.ref.k] < RANK[best.ref.k] && Math.hypot(s.p[0] - at[0], s.p[1] - at[1]) <= tolMm) best = s;
  }
  return best;
}

const latOf = (ref: SnapRef): Vec2 => ref.k === 'g' ? [ref.i + ref.u[0] / ref.u[1], ref.j + ref.v[0] / ref.v[1]] : ref.near;

/** The refs of a stroke in drawing order, first point first. */
function mapRefs(s: Stroke, f: (r: SnapRef) => SnapRef): Stroke {
  if (s.kind === 'arc') {
    const out = { ...s, c: f(s.c), r: f(s.r) };
    if (s.from) out.from = f(s.from);
    if (s.to) out.to = f(s.to);
    return out;
  }
  if ('dir' in s) return { ...s, p: f(s.p) };
  return { ...s, p: f(s.p), q: f(s.q) };
}

/** Shifts every ref by one whole-period vector so the stroke's first point lies in the base repeat unit. */
export function normalizeStroke(r: Recipe, s: Stroke): Stroke {
  const [rA, rB] = r.geometry.repeat;
  const first = latOf(s.kind === 'arc' ? s.c : s.p);
  const di = Math.floor(first[0] / rA + NORMALIZE_EPS) * rA;
  const dj = Math.floor(first[1] / rB + NORMALIZE_EPS) * rB;
  if (di === 0 && dj === 0) return s;
  return mapRefs(s, ref => ref.k === 'g'
    ? { k: 'g', i: ref.i - di, j: ref.j - dj, u: ref.u, v: ref.v }
    : { ...ref, near: [ref.near[0] - di, ref.near[1] - dj] });
}
