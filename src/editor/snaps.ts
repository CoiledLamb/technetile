// Snap candidates around the cursor, from cached data (no worker round trip): the grid snaps of the
// cells near it, plus the intersection snaps the worker computed for F, translated to the period
// copies near it. Every ref returned resolves, as a stroke endpoint, to its point. Pure ES2022.

import {
  fromLattice, gridSnapCandidates, latticeBasis, periodVectors, resolveGridSnap, toLattice,
  type Rat, type SnapDensity, type SnapRef, type Stroke, type Vec2,
} from '../kernel/index';
import type { Built } from './kernelClient';
import { latticeCircleSteps, type Recipe } from './recipe';

export interface Snap { ref: SnapRef; p: Vec2 } // p in mm, already in the copy the cursor is in

const MAX_GRID_CELLS = 400; // wider than this (very low zoom) offers no grid snaps
const MAX_COPIES = 100;     // likewise for period copies of the intersection snaps
const COINCIDENT_MM = 1e-3; // nearestSnap's default "same point" distance
const NORMALIZE_EPS = 1e-9;

type GRef = Extract<SnapRef, { k: 'g' }>;
let gridCache: { key: string; base: { ref: GRef; p: Vec2 }[] } | null = null;

/** The grid snaps of cell (0,0) with their points, cached per skeleton and density. */
function baseGrid(r: Recipe, density: SnapDensity | 1): { ref: GRef; p: Vec2 }[] {
  const sk = r.geometry.skeleton;
  const key = `${JSON.stringify(sk)}|${density}`;
  if (gridCache?.key === key) return gridCache.base;
  const base = gridSnapCandidates(sk, density, [0, 0]).map(ref => ({ ref, p: resolveGridSnap(sk, ref) }));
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

/**
 * The grid density shown when grid points must sit at least `minSpacingMm` apart: the recipe's
 * density, else its largest divisor that is far enough apart (so the points shown are always a
 * subset of the full set), down to 1 (corners and centres). Zoomed out, ⅙ shows as ⅓, ½, then none.
 */
export function shownDensity(r: Recipe, minSpacingMm: number): SnapDensity | 1 {
  const sk = r.geometry.skeleton;
  const { a, b } = latticeBasis(sk);
  // Grid spacing at density d: a d-th of the shortest cell side (a hexagon's side is its lattice step / √3).
  const side = Math.min(Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1])) / (sk.lattice === 'hexagon' ? Math.sqrt(3) : 1);
  const d = r.snapDensity;
  for (let k = d; k > 1; k--) if (d % k === 0 && side / k >= minSpacingMm) return k as SnapDensity;
  return 1;
}

/**
 * Snaps within radiusMm of the cursor. `minSpacingMm` thins the grid snaps to a coarser density
 * when the recipe's would crowd closer than that (shownDensity); the draw tool passes the on-screen
 * minimum, so what is shown is what a click can land on.
 */
export function snapsNear(r: Recipe, built: Built, cursor: Vec2, radiusMm: number, opts?: { gridOnly?: boolean; minSpacingMm?: number }): Snap[] {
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
    const base = baseGrid(r, opts?.minSpacingMm ? shownDensity(r, opts.minSpacingMm) : r.snapDensity);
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
  const extra = polarSnaps(r, built);
  if ((2 * pu + 1) * (2 * pv + 1) > MAX_COPIES || (built.snaps.length === 0 && extra.length === 0)) return out;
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
  for (const s of [...built.snaps, ...extra]) {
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

/** Resolved point of a ref: grid refs exactly, any other at its `near` (which is its point). */
const pointOf = (r: Recipe, ref: SnapRef): Vec2 => (ref.k === 'g' ? resolveGridSnap(r.geometry.skeleton, ref) : fromLattice(r.geometry.skeleton, ref.near));

const gcd = (a: number, b: number): number => { while (b) [a, b] = [b, a % b]; return a; };
const reduce = (n: number, d: number): Rat => { const g = gcd(n, d); return [n / g, d / g]; };

let polarCache: { key: unknown; steps: number | undefined; out: Snap[] } | null = null;

/**
 * Polar snaps (period copy 0): with `circleSteps` N set, points at k/N of a turn round every full
 * circle, counted from the lattice's 0° and again from 90°, so an odd N gives a figure standing on
 * a point as well as one lying on its side. Each is a stroke-point ref (f = k/N), so the kernel
 * resolves it exactly; the worker already offers the lattice's own steps, which are left out here.
 */
export function polarSnaps(r: Recipe, built: Built): Snap[] {
  const N = r.circleSteps;
  if (N === undefined) return [];
  if (polarCache && polarCache.key === built.geometry && polarCache.steps === N) return polarCache.out;
  const g = built.geometry, sk = g.skeleton;
  const base = latticeCircleSteps(sk.lattice);
  const fs: Rat[] = [];
  const seen = new Set<string>();
  for (const phase of N % 4 === 0 ? [0] : [0, 1]) {
    for (let k = 0; k < N; k++) {
      const f = reduce((4 * k + phase * N) % (4 * N), 4 * N); // k/N + phase/4, in [0, 1)
      if ((f[0] * base) % f[1] === 0) continue; // a lattice step: the worker offers it
      const key = `${f[0]}/${f[1]}`;
      if (!seen.has(key)) { seen.add(key); fs.push(f); }
    }
  }
  const out: Snap[] = [];
  const rr: Recipe = { ...r, geometry: g };
  for (const s of g.strokes) {
    if (s.kind !== 'arc' || s.from || s.to) continue; // full circles only, as the kernel's stroke points
    const c = pointOf(rr, s.c), q = pointOf(rr, s.r);
    const rad = Math.hypot(q[0] - c[0], q[1] - c[1]);
    if (!(rad > 0)) continue;
    for (const f of fs) {
      const t = (sk.rotationDeg * Math.PI) / 180 + (f[0] / f[1]) * 2 * Math.PI;
      const p: Vec2 = [c[0] + rad * Math.cos(t), c[1] + rad * Math.sin(t)];
      const n = toLattice(sk, p);
      out.push({ ref: { k: 'p', s: s.id, f, near: [n[0] + 0, n[1] + 0] }, p });
    }
  }
  polarCache = { key: built.geometry, steps: N, out };
  return out;
}

const RANK = { g: 0, x: 1, p: 2, f: 3 } as const; // at one point: a grid snap, then an intersection, then a stroke point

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
