// Physical piece instances over the texture extent (plan 4a §5.1): which piece, in which period copy,
// each point of the texture lies in, with each instance's seeded window into the marble slab.
// Pure ES2022.
//
// How a point finds its piece: the nearest edge copy wins, and the side of that edge gives the
// instance. The nearest point of all edges to a point inside a face lies on that face's boundary, so
// this is exact up to the edge; at a shared endpoint the edge leaving it closest in direction to the
// point decides (see `probeDist`).
// The grid lists, per bin, every edge copy that can be nearest to some point of the bin.
//
// Frames. A torus face is unwrapped by translating each planar part by its offset (periods); "copy c"
// of a torus face is that unwrapped face translated by c periods. A physical piece joins torus faces
// through groove and inlay edges; walking them gives each face a shift r relative to the piece's
// largest face (its root), so piece copy k is root copy k with every other face at copy k + r.
// A point of planar face pf (part offset o) in lattice copy (i, j) of F lies in torus face copy
// (i, j) − o, so in piece copy (i, j) − o − r.

import { bbox, translate, type Curve } from '../kernel/curves';
import type { Arrangement, Vec2 } from '../kernel/index';
import { mulberry32 } from '../kernel/fuzz';
import type { Marble } from '../editor/material';
import { curveOverflow, periodCopies } from '../editor/copies';
import { hash32 } from './veins';

export interface PackedPieces {
  extentMm: [number, number];
  /** 8 floats per edge copy, the packEdges layout: seg [0, role, ax, ay, bx, by, 0, 0]; arc [1, role, cx, cy, r, t0, t1, 0]. */
  edges: Float32Array;
  /** 8 floats per edge copy: [leftInst, leftRefX, leftRefY, 0, rightInst, rightRefX, rightRefY, 0]; −1 for no instance. */
  sides: Float32Array;
  count: number;
  /**
   * 8 floats per instance: [slabX, slabY, rotationRad, tone in −1…1, wraps, tone2, tone3, tone4] (tones, each −1…1: lightness, chroma/contrast, hue/cloud, structure/shade angle). A wrapping
   * instance (wraps 1) reads the extent-periodic network, at an offset within the extent; others read the slab.
   */
  instances: Float32Array;
  instanceCount: number;
  /** Each instance's physical piece (classified.physicalPieces index). */
  pieceOfInstance: number[];
  /** The instance everywhere when there are no edges (a poured period), else −1. */
  fallback: number;
  grid: { nx: number; ny: number; starts: Int32Array; items: Int32Array };
}

const ROLE = { joint: 0, inlay: 1, groove: 2 } as const;
const MAX_BINS = 256;

type IVec = [number, number];

// ---------------------------------------------------------------------------------------------
// Rounding and hashing

/** x rounded to a step, biased off exact halves (as kernel/hash.ts) so float noise picks one side. */
const roundTo = (x: number, step: number): number => Math.round(x / step + 1e-6) + 0;

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Lattice coordinates (u, v) of a mm point relative to the lattice origin. */
function latticeCoords(A: Vec2, B: Vec2, p: Vec2): Vec2 {
  const det = A[0] * B[1] - A[1] * B[0];
  return [(p[0] * B[1] - p[1] * B[0]) / det, (A[0] * p[1] - A[1] * p[0]) / det];
}

/**
 * Per physical piece, a uint32 key from its own geometry: each face's centroid, reduced into the
 * period cell at the lattice origin and rounded to 0.01 mm, and its area rounded to 1 mm², sorted.
 * Kernel ids renumber on every edit; this does not, so an untouched piece keeps its key.
 */
export function pieceKeys(arr: Arrangement): number[] {
  const { A, B } = arr.period;
  const { torus, classified } = arr;
  return classified.physicalPieces.map(pp => {
    const parts = pp.faces.map(f => {
      const tf = torus.faces[f];
      const [u, v] = latticeCoords(A, B, tf.centroid);
      // Within 1e-7 of a cell side counts as on it, so ±noise there reduces to the same side.
      const fu = u - Math.floor(u + 1e-7), fv = v - Math.floor(v + 1e-7);
      const x = fu * A[0] + fv * B[0], y = fu * A[1] + fv * B[1];
      return `${roundTo(x, 0.01)},${roundTo(y, 0.01)},${roundTo(tf.areaMm2, 1)}`;
    }).sort();
    return hashString(parts.join(';'));
  });
}

// ---------------------------------------------------------------------------------------------
// Integer lattices in period-index space

/** A basis [[a, b], [0, d]] (a, d > 0) of the lattice the integer vectors span; null when it is not full rank. */
function hermite(gens: IVec[]): [IVec, IVec] | null {
  // Column 0 by Euclid over all generators, then the rest's column 1 by gcd.
  const vs = gens.map(g => [g[0], g[1]] as IVec).filter(g => g[0] !== 0 || g[1] !== 0);
  let top: IVec | null = null;
  const rest: IVec[] = [];
  for (const g of vs) {
    if (g[0] === 0) { rest.push(g); continue; }
    if (top === null) { top = g; continue; }
    let p: IVec = top, q: IVec = g;
    while (q[0] !== 0) {
      const m = Math.floor(p[0] / q[0]);
      const r: IVec = [p[0] - m * q[0], p[1] - m * q[1]];
      p = q; q = r;
    }
    top = p; rest.push(q);
  }
  if (top === null) return null;
  if (top[0] < 0) top = [-top[0], -top[1]];
  let d = 0;
  for (const r of rest) d = gcd(d, Math.abs(r[1]));
  if (d === 0) return null;
  return [top, [0, d]];
}
const gcd = (a: number, b: number): number => { while (b) [a, b] = [b, a % b]; return a; };
const mod = (x: number, m: number): number => ((x % m) + m) % m;

/** The canonical representative of k modulo the lattice with basis h. */
function reduce(k: IVec, h: [IVec, IVec]): IVec {
  const [[a, b], [, d]] = h;
  const m = Math.floor(k[0] / a);
  return [k[0] - m * a, mod(k[1] - m * b, d)];
}

// ---------------------------------------------------------------------------------------------
// Distance and side to an edge

/**
 * Distance from p to an edge copy at `o` in `e`, and a signed side score: + on the left, − on the
 * right. Arcs are CCW, so their left is the inside. Where the nearest point is an arc's end, the
 * side is taken from the arc's tangent there (the inside of the circle can lie on the other side).
 */
export function edgeDist(e: ArrayLike<number>, o: number, px: number, py: number): { d: number; s: number } {
  if (e[o] < 0.5) {
    const ax = e[o + 2], ay = e[o + 3], bx = e[o + 4], by = e[o + 5];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, l = Math.sqrt(l2);
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return { d: Math.hypot(px - ax - t * dx, py - ay - t * dy), s: l > 0 ? (dx * (py - ay) - dy * (px - ax)) / l : 0 };
  }
  const cx = e[o + 2], cy = e[o + 3], r = e[o + 4], t0 = e[o + 5], t1 = e[o + 6];
  const qx = px - cx, qy = py - cy, ql = Math.hypot(qx, qy);
  const u = mod(Math.atan2(qy, qx) - t0, 2 * Math.PI);
  if (u <= t1 - t0) return { d: Math.abs(ql - r), s: r - ql };
  const ax = cx + r * Math.cos(t0), ay = cy + r * Math.sin(t0), bx = cx + r * Math.cos(t1), by = cy + r * Math.sin(t1);
  const da = Math.hypot(px - ax, py - ay), db = Math.hypot(px - bx, py - by);
  const t = da <= db ? t0 : t1, vx = da <= db ? ax : bx, vy = da <= db ? ay : by;
  return { d: Math.min(da, db), s: -Math.sin(t) * (py - vy) - Math.cos(t) * (px - vx) };
}

/** An edge copy's length, mm. */
export function edgeLength(e: ArrayLike<number>, o: number): number {
  return e[o] < 0.5 ? Math.hypot(e[o + 4] - e[o + 2], e[o + 5] - e[o + 3]) : e[o + 4] * (e[o + 6] - e[o + 5]);
}

/**
 * Breaks a tie between edges equally near p, which share their nearest point: a vertex v. Each edge
 * is walked from its end nearer p by the same short arc length L, and the walk that ends nearest p
 * wins: its edge leaves v closest in direction to p − v, so it bounds the face p lies in (the segment
 * from p to v crosses no edge). At a cusp, where two edges leave v in one direction, it is the one
 * curving toward p.
 */
export function probeDist(e: ArrayLike<number>, o: number, px: number, py: number, L: number): number {
  if (e[o] < 0.5) {
    const ax = e[o + 2], ay = e[o + 3], bx = e[o + 4], by = e[o + 5];
    const len = Math.hypot(bx - ax, by - ay), t = len > 0 ? Math.min(1, L / len) : 0;
    const fromA = Math.hypot(px - ax, py - ay) <= Math.hypot(px - bx, py - by);
    const qx = fromA ? ax + t * (bx - ax) : bx + t * (ax - bx), qy = fromA ? ay + t * (by - ay) : by + t * (ay - by);
    return Math.hypot(px - qx, py - qy);
  }
  const cx = e[o + 2], cy = e[o + 3], r = e[o + 4], t0 = e[o + 5], t1 = e[o + 6];
  const da = Math.hypot(px - cx - r * Math.cos(t0), py - cy - r * Math.sin(t0));
  const db = Math.hypot(px - cx - r * Math.cos(t1), py - cy - r * Math.sin(t1));
  const dt = Math.min(t1 - t0, L / r);
  const t = da <= db ? t0 + dt : t1 - dt;
  return Math.hypot(px - cx - r * Math.cos(t), py - cy - r * Math.sin(t));
}

/** How close two distances must be to tie: float32 noise at the extent's largest coordinates, and then some. */
export const tieMm = (extentMm: [number, number]): number => 1e-3 + 4e-7 * Math.max(extentMm[0], extentMm[1]);

// ---------------------------------------------------------------------------------------------
// Packing

interface PieceInfo { root: number; ref: Vec2; wraps: IVec[]; key: number }

export function packPieces(arr: Arrangement, extentMm: [number, number], m: Pick<Marble, 'seed' | 'flowDeg' | 'alignment'>, slabMm: [number, number]): PackedPieces {
  const { planar, torus, classified } = arr;
  const { A, B } = arr.period;
  const [Ex, Ey] = extentMm;
  const keys = pieceKeys(arr);

  // Each torus face's part offsets, its physical piece, and its shift r within the piece.
  const faceOf: number[] = [], offOf: IVec[] = [];
  for (const f of torus.faces) for (const p of f.parts) { faceOf[p.planarFace] = f.id; offOf[p.planarFace] = p.offset; }
  const pieceOf: number[] = [], shift: IVec[] = [];
  const pieces: PieceInfo[] = classified.physicalPieces.map((pp, id) => {
    const root = pp.faces.reduce((a, b) => (torus.faces[b].areaMm2 > torus.faces[a].areaMm2 ? b : a));
    return { root, ref: torus.faces[root].centroid, wraps: pp.wraps, key: keys[id] };
  });
  classified.physicalPieces.forEach((pp, id) => {
    for (const f of pp.faces) pieceOf[f] = id;
    shift[pieces[id].root] = [0, 0];
  });
  // Walk groove and inlay edges from each root via BFS: shift(T2) − shift(T1) = o1 − o2 (as classes.ts).
  const adj: { to: number; d: IVec }[][] = Array.from({ length: torus.faces.length }, () => []);
  torus.edges.forEach((e, k) => {
    if ((classified.edgeRoles[k] ?? 'joint') === 'joint') return;
    for (const pc of e.pieces) {
      const f1 = planar.faceOfHalf[2 * pc.edge], f2 = planar.faceOfHalf[2 * pc.edge + 1];
      if (f1 < 0 || f2 < 0) continue;
      const o1 = offOf[f1], o2 = offOf[f2];
      const a = faceOf[f1], b = faceOf[f2];
      adj[a].push({ to: b, d: [o1[0] - o2[0], o1[1] - o2[1]] });
      adj[b].push({ to: a, d: [o2[0] - o1[0], o2[1] - o1[1]] });
    }
  });
  const queue = pieces.map(p => p.root);
  for (let head = 0; head < queue.length; head++) {
    const a = queue[head], sa = shift[a];
    for (const { to, d } of adj[a]) {
      if (shift[to]) continue;
      shift[to] = [sa[0] + d[0], sa[1] + d[1]];
      queue.push(to);
    }
  }

  // The extent as a lattice in period indices; a wrapping piece's copies are also equal along its wraps.
  const toIdx = (v: Vec2): IVec => { const [u, w] = latticeCoords(A, B, v); return [Math.round(u), Math.round(w)]; };
  const extentGens: IVec[] = [toIdx([Ex, 0]), toIdx([0, Ey])];
  const lattices = pieces.map(p => hermite([...extentGens, ...p.wraps]));

  // Instances, found as edge copies name them.
  const index = new Map<string, number>();
  const inst: number[] = [];
  const pieceOfInstance: number[] = [];
  const wrappedRef = (x: number, y: number): [number, number] => {
    const Rx = Math.max(1, roundTo(Ex, 0.01)), Ry = Math.max(1, roundTo(Ey, 0.01));
    return [mod(roundTo(x, 0.01), Rx), mod(roundTo(y, 0.01), Ry)];
  };
  const rot0 = m.flowDeg * Math.PI / 180;
  const squareExtent = Math.abs(Ex - Ey) <= 1e-9 * Ex;
  function instanceOf(piece: number, k: IVec): { id: number; ref: Vec2 } {
    const P = pieces[piece];
    const h = lattices[piece];
    const kc = h ? reduce(k, h) : k;
    const name = `${piece}:${kc[0]},${kc[1]}`;
    const wraps = P.wraps.length > 0;
    const ref: Vec2 = wraps ? [0, 0] : [P.ref[0] + k[0] * A[0] + k[1] * B[0], P.ref[1] + k[0] * A[1] + k[1] * B[1]];
    let id = index.get(name);
    if (id === undefined) {
      id = inst.length / 8;
      index.set(name, id);
      let slabX: number, slabY: number, rot: number, tone: number, tone2: number, tone3: number, tone4: number;
      if (wraps) {
        // One window for the whole piece, into a network periodic on the extent itself: a slab window
        // would not repeat with the texture, so the texture's own wrap would show a seam. Only tone is per copy.
        const rng = mulberry32(hash32(m.seed, P.key));
        slabX = rng() * Ex; slabY = rng() * Ey;
        const alongY = P.wraps.length === 1 && Math.abs(P.wraps[0][0] * A[0] + P.wraps[0][1] * B[0]) < 1e-6;
        rot = alongY && squareExtent ? Math.PI / 2 : 0; // a quarter turn repeats with the extent only when it is square
        const tr = mulberry32(hash32(m.seed, P.key, kc[0], kc[1], 7));
        tone = tr() * 2 - 1; tone2 = tr() * 2 - 1; tone3 = tr() * 2 - 1; tone4 = tr() * 2 - 1;
      } else {
        const [wx, wy] = wrappedRef(P.ref[0] + kc[0] * A[0] + kc[1] * B[0], P.ref[1] + kc[0] * A[1] + kc[1] * B[1]);
        const rng = mulberry32(hash32(m.seed, P.key, wx, wy));
        slabX = rng() * slabMm[0]; slabY = rng() * slabMm[1];
        rot = rot0 + m.alignment * (rng() - 0.5) * Math.PI;
        tone = rng() * 2 - 1; tone2 = rng() * 2 - 1; tone3 = rng() * 2 - 1; tone4 = rng() * 2 - 1;
      }
      inst.push(slabX, slabY, rot, tone, wraps ? 1 : 0, tone2, tone3, tone4);
      pieceOfInstance.push(piece);
    }
    return { id, ref };
  }
  const sideOf = (pf: number, ij: IVec): { id: number; ref: Vec2 } | null => {
    if (pf < 0) return null;
    const T = faceOf[pf], o = offOf[pf], r = shift[T] ?? [0, 0];
    return instanceOf(pieceOf[T], [ij[0] - o[0] - r[0], ij[1] - o[1] - r[1]]);
  };

  // Edge copies over the extent padded by more than any point's nearest-edge reach.
  const all: { c: Curve; role: number; pe: number }[] = [];
  torus.edges.forEach((e, k) => {
    const role = ROLE[classified.edgeRoles[k] ?? 'joint'];
    for (const pc of e.pieces) if (!planar.edges[pc.edge].virtual) all.push({ c: planar.edges[pc.edge].curve, role, pe: pc.edge });
  });
  const per = { A, B, O: arr.period.O };
  const cellMm = Math.hypot(A[0], A[1]) + Math.hypot(B[0], B[1]);

  if (all.length === 0) {
    if (pieces.length > 0) instanceOf(0, [0, 0]);
    return {
      extentMm: [Ex, Ey], edges: new Float32Array(0), sides: new Float32Array(0), count: 0,
      instances: Float32Array.from(inst), instanceCount: inst.length / 8, pieceOfInstance, fallback: inst.length > 0 ? 0 : -1,
      grid: { nx: 1, ny: 1, starts: new Int32Array(2), items: new Int32Array(0) },
    };
  }

  // Bins about as large as the typical spacing of edge copies, at most 256 a side.
  const perCopy = Math.abs(A[0] * B[1] - A[1] * B[0]);
  const estCopies = Math.max(1, all.length * (Ex * Ey) / perCopy);
  const size0 = Math.max(Ex / MAX_BINS, Ey / MAX_BINS, 0.5 * Math.sqrt((Ex * Ey) / estCopies));
  const nx = Math.min(MAX_BINS, Math.max(1, Math.ceil(Ex / size0)));
  const ny = Math.min(MAX_BINS, Math.max(1, Math.ceil(Ey / size0)));
  const bw = Ex / nx, bh = Ey / ny, half = 0.5 * Math.hypot(bw, bh);
  const overflow = curveOverflow(all.map(e => e.c), per);
  const tie = tieMm(extentMm);
  // A first guess at the farthest any point lies from an edge; doubled until every bin's reach fits.
  const maxArea = torus.faces.reduce((m2, f) => Math.max(m2, f.areaMm2), 0);
  for (let pad = 0.5 * Math.min(cellMm, Math.sqrt(maxArea)) + 2 * half + overflow + bw + bh; ; pad *= 2) {

    const ecopy: number[] = [], side: number[] = [];
    const box: number[] = []; // per edge copy: x0, y0, x1, y1 (mm)
    for (const [i, j] of periodCopies(per, [-pad - overflow, -pad - overflow], [Ex + pad + overflow, Ey + pad + overflow], Infinity)) {
      const v: Vec2 = [i * A[0] + j * B[0], i * A[1] + j * B[1]];
      for (const { c, role, pe } of all) {
        const t = translate(c, v);
        const [lo, hi] = bbox(t);
        if (hi[0] < -pad || lo[0] > Ex + pad || hi[1] < -pad || lo[1] > Ey + pad) continue;
        if (t.kind === 'seg') ecopy.push(0, role, t.a[0], t.a[1], t.b[0], t.b[1], 0, 0);
        else ecopy.push(1, role, t.c[0], t.c[1], t.r, t.t0, t.t1, 0);
        const L = sideOf(planar.faceOfHalf[2 * pe], [i, j]), R = sideOf(planar.faceOfHalf[2 * pe + 1], [i, j]);
        side.push(L ? L.id : -1, L ? L.ref[0] : 0, L ? L.ref[1] : 0, 0, R ? R.id : -1, R ? R.ref[0] : 0, R ? R.ref[1] : 0, 0);
        box.push(lo[0], lo[1], hi[0], hi[1]);
      }
    }
    const count = box.length / 4;

    // A bucket grid over the padded box, the bins' size, for the nearest-edge searches.
    const gx0 = -Math.ceil(pad / bw), gy0 = -Math.ceil(pad / bh);
    const gnx = nx - 2 * gx0, gny = ny - 2 * gy0;
    const bStarts = new Int32Array(gnx * gny + 1);
    const span: number[] = [];
    for (let id = 0; id < count; id++) {
      const x0 = Math.max(0, Math.floor(box[4 * id] / bw) - gx0), x1 = Math.min(gnx - 1, Math.floor(box[4 * id + 2] / bw) - gx0);
      const y0 = Math.max(0, Math.floor(box[4 * id + 1] / bh) - gy0), y1 = Math.min(gny - 1, Math.floor(box[4 * id + 3] / bh) - gy0);
      span.push(x0, x1, y0, y1);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) bStarts[y * gnx + x + 1]++;
    }
    for (let b = 0; b < gnx * gny; b++) bStarts[b + 1] += bStarts[b];
    const bItems = new Int32Array(bStarts[gnx * gny]);
    {
      const next = bStarts.slice(0, gnx * gny);
      for (let id = 0; id < count; id++) {
        const x0 = span[4 * id], x1 = span[4 * id + 1], y0 = span[4 * id + 2], y1 = span[4 * id + 3];
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) bItems[next[y * gnx + x]++] = id;
      }
    }
    const ef = ecopy; // plain array reads are faster than a typed array here
    const stamp = new Int32Array(count).fill(-1);

    // Per bin: d(c), the nearest edge from the centre, then every edge copy within d(c) + 2·half.
    const nb = nx * ny;
    let maxR = 0;
    const starts = new Int32Array(nb + 1);
    const items: number[] = [];
    for (let by = 0; by < ny; by++) for (let bx = 0; bx < nx; bx++) {
      const b = by * nx + bx;
      const cx = (bx + 0.5) * bw, cy = (by + 0.5) * bh;
      const gx = bx - gx0, gy = by - gy0;
      let best = Infinity;
      for (let ring = 0; ; ring++) {
        for (let y = gy - ring; y <= gy + ring; y++) for (let x = gx - ring; x <= gx + ring; x++) {
          if (Math.max(Math.abs(x - gx), Math.abs(y - gy)) !== ring || x < 0 || y < 0 || x >= gnx || y >= gny) continue;
          for (let q = bStarts[y * gnx + x]; q < bStarts[y * gnx + x + 1]; q++) {
            const d = edgeDist(ef, 8 * bItems[q], cx, cy).d;
            if (d < best) best = d;
          }
        }
        if (best <= ring * Math.min(bw, bh) || ring > Math.max(gnx, gny)) break;
      }
      const R = best + 2 * half + tie + 1e-6;
      maxR = Math.max(maxR, R);
      const x0 = Math.max(0, Math.floor((cx - R) / bw) - gx0), x1 = Math.min(gnx - 1, Math.floor((cx + R) / bw) - gx0);
      const y0 = Math.max(0, Math.floor((cy - R) / bh) - gy0), y1 = Math.min(gny - 1, Math.floor((cy + R) / bh) - gy0);
      const from = items.length;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        for (let q = bStarts[y * gnx + x]; q < bStarts[y * gnx + x + 1]; q++) {
          const id = bItems[q];
          if (stamp[id] === b) continue;
          stamp[id] = b;
          if (edgeDist(ef, 8 * id, cx, cy).d <= R) items.push(id);
        }
      }
      // Ascending ids, so the shader and instanceAt visit candidates in the same order.
      const seg = items.slice(from).sort((p, q) => p - q);
      for (let t = 0; t < seg.length; t++) items[from + t] = seg[t];
      starts[b + 1] = items.length;
    }

    if (maxR + overflow > pad) continue; // an edge copy beyond the pad could be some bin's candidate
    return {
      extentMm: [Ex, Ey], edges: Float32Array.from(ecopy), sides: Float32Array.from(side), count,
      instances: Float32Array.from(inst), instanceCount: inst.length / 8, pieceOfInstance, fallback: -1,
      grid: { nx, ny, starts, items: Int32Array.from(items) },
    };
  }
}

/** The CPU twin of the shader's rule: the instance and its reference point at p (mm, any copy); null in no piece. */
export function instanceAt(pk: PackedPieces, p: [number, number]): { inst: number; ref: [number, number] } | null {
  if (pk.count === 0) return pk.fallback >= 0 ? { inst: pk.fallback, ref: [0, 0] } : null;
  const [Ex, Ey] = pk.extentMm;
  const x = mod(p[0], Ex), y = mod(p[1], Ey);
  const { nx, ny, starts, items } = pk.grid;
  const b = Math.min(ny - 1, Math.floor(y / (Ey / ny))) * nx + Math.min(nx - 1, Math.floor(x / (Ex / nx)));
  const tie = tieMm(pk.extentMm);
  let bd = Infinity, be = -1;
  for (let q = starts[b]; q < starts[b + 1]; q++) {
    const d = edgeDist(pk.edges, 8 * items[q], x, y).d;
    if (d < bd) { bd = d; be = items[q]; }
  }
  if (be < 0) return null;
  // Ties: the shortest tied edge bounds the walk, so no walk runs off its edge's end.
  let L = bd, ties = 0;
  for (let q = starts[b]; q < starts[b + 1]; q++) {
    const o = 8 * items[q];
    if (edgeDist(pk.edges, o, x, y).d <= bd + tie) { L = Math.min(L, edgeLength(pk.edges, o)); ties++; }
  }
  if (ties > 1) {
    let bp = Infinity;
    for (let q = starts[b]; q < starts[b + 1]; q++) {
      const o = 8 * items[q];
      if (edgeDist(pk.edges, o, x, y).d > bd + tie) continue;
      const pd = probeDist(pk.edges, o, x, y, 0.5 * L);
      if (pd < bp) { bp = pd; be = items[q]; }
    }
  }
  const bs = edgeDist(pk.edges, 8 * be, x, y).s;
  const o = 8 * be + (bs >= 0 ? 0 : 4);
  const inst = pk.sides[o];
  if (inst < 0) return null;
  return { inst, ref: [pk.sides[o + 1], pk.sides[o + 2]] };
}
