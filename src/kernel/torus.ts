// Torus gluing of the planar arrangement in F: geometric edges, torus faces and their metrics.
//
// Task 5 built a planar half-edge structure inside the fundamental parallelogram F. Here F's
// opposite sides are glued (L ↔ R, D ↔ U) into the torus the pattern really lives on.
//
// Conventions
// - Gluing pairs virtual side pieces by their `side` intervals (bit-identical across a pair, see
//   planar.ts), never by vertex positions. Of each virtual edge exactly one half-edge lies inside
//   F (has a face); the two inside halves of a matched pair are twins on the torus.
// - Offsets are integer period pairs (m, n): a part is unwrapped by translating its planar face by
//   m·A + n·B. Across a matched pair the face touching L sits at offset (+1, 0) relative to the
//   face touching R, and the face touching D at (0, +1) relative to the face touching U (the low
//   side's face moves onto the high side; the plan's wording had D/U the other way round, which
//   puts the two faces a period apart instead of adjacent). A weighted union-find over planar faces gives each
//   part its offset relative to the torus face's first (lowest-id) part; a gluing that disagrees
//   with the offsets already implied adds the difference to the face's wrap lattice, kept as a
//   reduced basis of 0, 1 or 2 integer vectors (Lagrange–Gauss in mm, first non-zero component
//   positive, shorter first).
// - Torus next. Deleting the glued virtual edges from the glued half-edge structure gives the
//   torus boundary walk of each face: after a real half-edge h, take next(h) and, while it is a
//   virtual half-edge n, replace it by next(twinOnTorus(n)) — the next outgoing half-edge around
//   the same torus vertex.
// - Geometric edges chain real pieces through torus vertices of real degree 2 that are on an F
//   side, artificial `loop` vertices, or smooth (anti-parallel tangents, matching curvature). The
//   remaining torus vertices with real edges are the real vertices. A chain is listed from its
//   lowest planar edge (closed chains start there, in its own direction).
// - Ids are array indices, in order of the lowest planar face / edge / vertex they contain.
// - Exact where it matters: areas are Task 5's exact areas, area moments are exact on the true
//   curves (chord polygon plus circular segments), and so is `locateFace` (winding numbers). Only
//   the inradius half of `minWidthMm` (polylabel) works on rings flattened at flatMm.
// - `minWidthMm` is the narrowest place in the face (spec §12.6): min(2 × inradius, shortest neck)
//   of the face unwrapped into the plane: a 0-wrap face as is, a single-wrap face across enough
//   copies along its wrap (middle copy), a two-wrap face with any real boundary (holes, slits)
//   across a 3 × 3 block of copies along its two wraps. A neck is a double-normal chord between two
//   exact boundary curves (neck.ts), one end on the base copy, staying inside the copies. Only a
//   face with no real boundary at all (the whole torus) reads the sentinel min(|A|, |B|).
//   Copies are subsets of the unwrapped face, so the inradius can only under-read and every neck
//   found is real. The neck search is exact (no sampling); it can read wide only where (1) a neck's
//   chord would leave the copies (cross a cap): past the ±M copies of a single-wrap strip, or out of
//   the 3 × 3 block; (2) a chord passes within tolMm of another boundary curve or of the centre of a
//   through-centre family (counted as blocked); (3) an end lies within tolMm of a real vertex. In
//   cases (2) and (3) the error is tolMm-sized.
// - Output is JSON-lossless: no Infinity, NaN or −0; optional fields are omitted, not undefined.

import polylabel from 'polylabel';
import { bbox, flatten, length, pointAt, signedCurvature, tangentAt, translate, type Curve } from './curves';
import { GeometryError } from './errors';
import type { Domain } from './instantiate';
import { shortestNeck, type Bound } from './neck';
import { pointInFace, subtended, type Planar } from './planar';
import type { Vec2 } from './types';

export interface TorusFace {
  id: number;
  parts: { planarFace: number; offset: [number, number] }[];   // offset in periods, to unwrap
  areaMm2: number; perimeterMm: number; holeCount: number;
  wraps: [number, number][];        // 0, 1 or 2 independent wrap vectors (periods)
  centroid: Vec2; principalAxisRad: number;
  minAngleDeg: number;              // 180 if the face has no corners
  corners: { at: Vec2; angleDeg: number }[]; // one per corner occurrence (as boundaryDegrees), at its vertex in F
  minWidthMm: number;               // min(2 × inradius, shortest neck) (§12.6); min(|A|,|B|) for a two-wrap face with no boundary
  boundaryDegrees: number[];        // sorted degrees of the real vertices on this face's boundary, one per corner occurrence
  interiorPoint: Vec2;
}
export interface TorusEdge {
  id: number; pieces: { edge: number; reversed: boolean }[];   // ordered chain, consistent direction
  strokes: string[];                // all strokes contributing (incl. mergedFrom), joined smoothly
  closed: boolean;                  // a loop with no real vertex
  left: number; right: number; dangling: boolean;
  kind: 'seg' | 'arc'; radius?: number; centre?: Vec2;
  lengthMm: number; midpoint: Vec2; midTangent: Vec2;
}
export interface Torus { faces: TorusFace[]; edges: TorusEdge[]; realVertices: Vec2[]; eulerVertexCount: number }

type IVec = [number, number];
type Side = 'L' | 'R' | 'D' | 'U';

const TAU = 2 * Math.PI;
const SMOOTH_CROSS = 1e-7; // |cross| of unit tangents below which two directions are collinear
const SMOOTH_CURV = 1e-7; // × 1/minCellMm: curvatures closer than this match
const ISOTROPIC = 1e-9; // relative anisotropy of the second moments below which the axis is 0
const MAX_COPIES = 8; // most copies on each side of the middle when unwrapping a single-wrap face
const COARSE_STEPS = 64; // the inradius certificate's coarse polylabel runs at precision U / COARSE_STEPS
const FULL_REL = 1e-12; // same full-circle test as curves.ts
const SIDE_NUDGE = 0.25; // × tolMm: how far locateFace pulls a point on F's sides inside F
/** Offset of the partner part across a glued side, relative to the part touching that side. */
const PARTNER: Record<Side, IVec> = { L: [-1, 0], R: [1, 0], D: [0, -1], U: [0, 1] };

// ---------------------------------------------------------------------------------------------
// Small helpers

const cross = (p: Vec2, q: Vec2): number => p[0] * q[1] - p[1] * q[0];
const dot = (p: Vec2, q: Vec2): number => p[0] * q[0] + p[1] * q[1];
const nz = (x: number): number => x + 0; // −0 → 0 (JSON loses the sign of zero)
const startOf = (c: Curve): number => (c.kind === 'seg' ? 0 : c.t0);
const endOf = (c: Curve): number => (c.kind === 'seg' ? 1 : c.t1);
const isFull = (c: Curve): boolean => c.kind === 'arc' && c.t1 - c.t0 >= TAU * (1 - FULL_REL);
const modTau = (x: number): number => { const m = x % TAU; return m < 0 ? m + TAU : m; };
const mmOf = (d: { A: Vec2; B: Vec2 }, o: IVec): Vec2 => [o[0] * d.A[0] + o[1] * d.B[0], o[0] * d.A[1] + o[1] * d.B[1]];
const internal = (msg: string): GeometryError => new GeometryError('internal', `torus: ${msg}`);

function gcd(a: number, b: number): number {
  a = Math.abs(a); b = Math.abs(b);
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

function shoelace(ring: Vec2[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += cross(ring[j], ring[i]);
  return s / 2;
}

class UnionFind {
  private parent: number[];
  constructor(n: number) { this.parent = Array.from({ length: n }, (_, i) => i); }
  find(x: number): number {
    while (this.parent[x] !== x) { this.parent[x] = this.parent[this.parent[x]]; x = this.parent[x]; }
    return x;
  }
  /** The smaller root becomes the root, so a root is always its set's lowest index. */
  union(a: number, b: number): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/** Union-find with integer offsets: pot[x] = offset(x) − offset(root) after find(x). */
export class OffsetUnionFind {
  readonly parent: number[];
  readonly pot: IVec[];
  readonly conflicts: IVec[][];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
    this.pot = Array.from({ length: n }, (): IVec => [0, 0]);
    this.conflicts = Array.from({ length: n }, (): IVec[] => []);
  }
  find(x: number): number {
    const path: number[] = [];
    let r = x;
    while (this.parent[r] !== r) { path.push(r); r = this.parent[r]; }
    for (let i = path.length - 1; i >= 0; i--) {
      const n = path[i], p = this.parent[n];
      if (p !== r) { this.pot[n] = [this.pot[n][0] + this.pot[p][0], this.pot[n][1] + this.pot[p][1]]; this.parent[n] = r; }
    }
    return r;
  }
  /** Records offset(b) − offset(a) = d. A disagreement with the implied offsets is a wrap. */
  union(a: number, b: number, d: IVec): void {
    const ra = this.find(a), rb = this.find(b);
    const pa = this.pot[a], pb = this.pot[b];
    if (ra === rb) {
      const c: IVec = [pb[0] - pa[0] - d[0], pb[1] - pa[1] - d[1]];
      if (c[0] !== 0 || c[1] !== 0) this.conflicts[ra].push(c);
      return;
    }
    if (ra < rb) {
      this.parent[rb] = ra;
      this.pot[rb] = [pa[0] + d[0] - pb[0], pa[1] + d[1] - pb[1]];
      this.conflicts[ra].push(...this.conflicts[rb]);
    } else {
      this.parent[ra] = rb;
      this.pot[ra] = [pb[0] - d[0] - pa[0], pb[1] - d[1] - pa[1]];
      this.conflicts[rb].push(...this.conflicts[ra]);
    }
  }
}

/**
 * Reduced basis of the integer lattice spanned by vs: Euclid on the first component (Hermite
 * form), then Lagrange–Gauss in the mm metric of (A, B). Each vector has its first non-zero
 * component positive; shorter first, ties by components.
 */
export function reduceLattice(vs: IVec[], d: { A: Vec2; B: Vec2 }): IVec[] {
  const zeroX: number[] = [];
  let withX: IVec[] = [];
  for (const v of vs) {
    if (v[0] !== 0) withX.push([v[0], v[1]]);
    else if (v[1] !== 0) zeroX.push(v[1]);
  }
  while (withX.length > 1) {
    withX.sort((u, v) => Math.abs(u[0]) - Math.abs(v[0]));
    const p = withX[0];
    const rest: IVec[] = [p];
    for (let i = 1; i < withX.length; i++) {
      const q = Math.trunc(withX[i][0] / p[0]);
      const s: IVec = [withX[i][0] - q * p[0], withX[i][1] - q * p[1]];
      if (s[0] !== 0) rest.push(s);
      else if (s[1] !== 0) zeroX.push(s[1]);
    }
    withX = rest;
  }
  const g = zeroX.reduce((acc, y) => gcd(acc, y), 0);
  let basis: IVec[] = [];
  if (withX.length === 1) {
    const p = withX[0];
    if (g > 0) basis = [[p[0], ((p[1] % g) + g) % g], [0, g]];
    else basis = [p];
  } else if (g > 0) basis = [[0, g]];

  const n2 = (v: IVec): number => { const w = mmOf(d, v); return dot(w, w); };
  if (basis.length === 2) {
    let [u, v] = basis;
    if (n2(u) > n2(v)) [u, v] = [v, u];
    for (let it = 0; it < 64; it++) {
      const wu = mmOf(d, u), wv = mmOf(d, v);
      const m = Math.round(dot(wu, wv) / dot(wu, wu));
      if (m !== 0) v = [v[0] - m * u[0], v[1] - m * u[1]];
      if (n2(v) < n2(u)) [u, v] = [v, u];
      else break;
    }
    basis = [u, v];
  }
  return basis
    .map((v): IVec => (v[0] < 0 || (v[0] === 0 && v[1] < 0) ? [nz(-v[0]), nz(-v[1])] : [nz(v[0]), nz(v[1])]))
    .sort((u, v) => n2(u) - n2(v) || u[0] - v[0] || u[1] - v[1]);
}

// ---------------------------------------------------------------------------------------------
// Exact area moments

export interface Moments { a: number; x: number; y: number; xx: number; yy: number; xy: number }
const zeroMoments = (): Moments => ({ a: 0, x: 0, y: 0, xx: 0, yy: 0, xy: 0 });

/** Green's-theorem moments of the straight edge p → q (exact polygon terms). */
function addEdge(m: Moments, p: Vec2, q: Vec2): void {
  const c = cross(p, q);
  m.a += c / 2;
  m.x += ((p[0] + q[0]) * c) / 6;
  m.y += ((p[1] + q[1]) * c) / 6;
  m.xx += ((p[0] * p[0] + p[0] * q[0] + q[0] * q[0]) * c) / 12;
  m.yy += ((p[1] * p[1] + p[1] * q[1] + q[1] * q[1]) * c) / 12;
  m.xy += ((p[0] * q[1] + 2 * p[0] * p[1] + 2 * q[0] * q[1] + q[0] * p[1]) * c) / 24;
}

/**
 * Moments contributed by traversing curve c (reversed flips it), shifted by `shift`: its chord's
 * polygon term plus, for an arc, the signed circular segment between chord and arc. Segment
 * moments come from sector − triangle in the frame of the arc's bisector and hold for any
 * half-angle α ∈ (0, π].
 */
function addCurve(m: Moments, c: Curve, reversed: boolean, shift: Vec2): void {
  const p0 = pointAt(c, startOf(c)), p1 = pointAt(c, endOf(c));
  const a: Vec2 = [p0[0] + shift[0], p0[1] + shift[1]], b: Vec2 = [p1[0] + shift[0], p1[1] + shift[1]];
  if (reversed) addEdge(m, b, a); else addEdge(m, a, b);
  if (c.kind !== 'arc') return;
  const sg = reversed ? -1 : 1;
  const al = (isFull(c) ? TAU : c.t1 - c.t0) / 2, phi = (c.t0 + c.t1) / 2;
  const s = Math.sin(al), k = Math.cos(al), r = c.r, r4 = r ** 4;
  const A = r * r * (al - s * k);
  const X = (2 / 3) * r ** 3 * s ** 3;
  const XX = (r4 / 4) * (al + s * k) - (r4 * s * k ** 3) / 2;
  const YY = (r4 / 4) * (al - s * k) - (r4 * s ** 3 * k) / 6;
  const cp = Math.cos(phi), sp = Math.sin(phi);
  const gx = cp * X, gy = sp * X;
  const gxx = cp * cp * XX + sp * sp * YY, gyy = sp * sp * XX + cp * cp * YY, gxy = cp * sp * (XX - YY);
  const cx = c.c[0] + shift[0], cy = c.c[1] + shift[1];
  m.a += sg * A;
  m.x += sg * (gx + cx * A);
  m.y += sg * (gy + cy * A);
  m.xx += sg * (gxx + 2 * cx * gx + cx * cx * A);
  m.yy += sg * (gyy + 2 * cy * gy + cy * cy * A);
  m.xy += sg * (gxy + cx * gy + cy * gx + cx * cy * A);
}

/** Axis angle normalised to (−π/2, π/2]. */
function normAxis(axis: number): number {
  if (axis > Math.PI / 2) axis -= Math.PI;
  if (axis <= -Math.PI / 2) axis += Math.PI;
  return nz(axis);
}

/** Direction of a wrap vector (mm) as an axis angle in (−π/2, π/2]. */
export const wrapAxis = (W: Vec2): number => normAxis(Math.atan2(W[1], W[0]));

/** Principal axis of area moments (taken about any origin), in (−π/2, π/2]; 0 when isotropic. */
export function momentAxis(m: Moments): number {
  const cx = m.x / m.a, cy = m.y / m.a;
  const sxx = m.xx - m.a * cx * cx, syy = m.yy - m.a * cy * cy, sxy = m.xy - m.a * cx * cy;
  return Math.hypot(2 * sxy, sxx - syy) > ISOTROPIC * (sxx + syy) ? normAxis(0.5 * Math.atan2(2 * sxy, sxx - syy)) : 0;
}

/** Exact area moments about domain.O of planar faces, each unwrapped by its period offset. */
export function partMoments(domain: Domain, P: Planar, parts: { planarFace: number; offset: [number, number] }[]): Moments {
  const halvesOf = new Map<number, number[]>();
  for (const p of parts) halvesOf.set(p.planarFace, []);
  P.faceOfHalf.forEach((f, h) => { if (f >= 0 && halvesOf.has(f)) halvesOf.get(f)!.push(h); });
  const m = zeroMoments();
  for (const p of parts) {
    const off = mmOf(domain, p.offset);
    const shift: Vec2 = [off[0] - domain.O[0], off[1] - domain.O[1]];
    for (const h of halvesOf.get(p.planarFace)!) addCurve(m, P.edges[P.half[h].edge].curve, P.half[h].reversed, shift);
  }
  return m;
}

// ---------------------------------------------------------------------------------------------
// Glue

export function glue(domain: Domain, P: Planar): Torus {
  const { O, A, B, flatMm, minCellMm } = domain;
  const { vertices, edges, half, faceOfHalf } = P;
  const isVirtual = (h: number): boolean => edges[half[h].edge].virtual !== false;
  const curveOf = (h: number): Curve => edges[half[h].edge].curve;
  const startTan = (h: number): Vec2 => { const c = curveOf(h); return half[h].reversed ? tangentAt(c, endOf(c), true) : tangentAt(c, startOf(c), false); };
  const endTan = (h: number): Vec2 => { const c = curveOf(h); return half[h].reversed ? tangentAt(c, startOf(c), true) : tangentAt(c, endOf(c), false); };
  const curv = (h: number): number => signedCurvature(curveOf(h), half[h].reversed);
  const curvTol = SMOOTH_CURV / minCellMm;
  const limit = half.length + 1;

  // 1. Match side pieces by interval; glue vertices and faces.
  const match = new Array<number>(half.length).fill(-1); // inside virtual half → its twin on the torus
  const vuf = new UnionFind(vertices.length);
  const fuf = new OffsetUnionFind(P.faces.length);
  const inside = (e: number): number => {
    const a = faceOfHalf[2 * e] >= 0, b = faceOfHalf[2 * e + 1] >= 0;
    if (a === b) throw internal(`virtual edge ${e} has ${a ? 'two faces' : 'no face'}`);
    return a ? 2 * e : 2 * e + 1;
  };
  const sideEdges = (k: Side): number[] => edges.filter(e => e.virtual === k).sort((x, y) => x.side![0] - y.side![0]).map(e => e.id);
  for (const [lo, hi, d] of [['R', 'L', [1, 0]], ['U', 'D', [0, 1]]] as const) { // offset(hi face) − offset(lo face) = d
    const xs = sideEdges(lo), ys = sideEdges(hi);
    if (xs.length !== ys.length) throw internal(`sides ${lo} and ${hi} have ${xs.length} and ${ys.length} pieces`);
    xs.forEach((ex, i) => {
      const ey = ys[i];
      const sx = edges[ex].side!, sy = edges[ey].side!;
      if (sx[0] !== sy[0] || sx[1] !== sy[1]) throw internal(`side pieces ${lo}${ex} and ${hi}${ey} differ`);
      const hx = inside(ex), hy = inside(ey);
      match[hx] = hy; match[hy] = hx;
      vuf.union(half[2 * ex].origin, half[2 * ey].origin);
      vuf.union(half[2 * ex + 1].origin, half[2 * ey + 1].origin);
      fuf.union(faceOfHalf[hx], faceOfHalf[hy], [d[0], d[1]]);
    });
  }

  // 2. Torus faces: parts with offsets, wrap lattice.
  const faceOfPlanar = new Array<number>(P.faces.length).fill(-1);
  const rootOf: number[] = [];
  const faceOfRoot = new Array<number>(P.faces.length).fill(-1);
  const parts: { planarFace: number; offset: [number, number] }[][] = [];
  for (const f of P.faces) {
    const r = fuf.find(f.id);
    let k = faceOfRoot[r];
    if (k < 0) { k = faceOfRoot[r] = parts.length; rootOf.push(r); parts.push([]); }
    faceOfPlanar[f.id] = k;
    parts[k].push({ planarFace: f.id, offset: [nz(fuf.pot[f.id][0]), nz(fuf.pot[f.id][1])] });
  }
  const nf = parts.length;
  const wraps = rootOf.map(r => reduceLattice(fuf.conflicts[r], domain));
  const tfOfHalf = (h: number): number => faceOfPlanar[faceOfHalf[h]];

  // 3. Torus vertices. A class is identified by its root, its lowest planar vertex.
  const tv = vertices.map((_, v) => vuf.find(v));
  const outs: number[][] = vertices.map(() => []);
  half.forEach((h, i) => { if (!isVirtual(i)) outs[tv[h.origin]].push(i); });
  const special = vertices.map(() => false); // on an F side, or an artificial loop vertex
  vertices.forEach((v, i) => { if (v.loop) special[tv[i]] = true; });
  edges.forEach((e, i) => { if (e.virtual) { special[tv[half[2 * i].origin]] = true; special[tv[half[2 * i + 1].origin]] = true; } });
  const smooth = (o1: number, o2: number): boolean => {
    const t1 = startTan(o1), t2 = startTan(o2);
    return Math.abs(cross(t1, t2)) < SMOOTH_CROSS && dot(t1, t2) < 0 && Math.abs(curv(o1) + curv(o2)) < curvTol;
  };
  const pass = vertices.map((_, c) => tv[c] === c && outs[c].length === 2 && (special[c] || smooth(outs[c][0], outs[c][1])));
  const isReal = (c: number): boolean => tv[c] === c && outs[c].length > 0 && !pass[c];
  const realVertices: Vec2[] = [];
  vertices.forEach((v, i) => { if (isReal(i)) realVertices.push([v.p[0], v.p[1]]); });

  // 4. Geometric edges: chains of real pieces through pass-through vertices.
  const endV = (h: number): number => tv[half[h ^ 1].origin];
  const cont = (h: number): number => {
    const c = endV(h);
    if (!pass[c]) return -1;
    const [a, b] = outs[c];
    return (h ^ 1) === a ? b : a;
  };
  const prev = (h: number): number => {
    const c = tv[half[h].origin];
    if (!pass[c]) return -1;
    const [a, b] = outs[c];
    return (h === a ? b : a) ^ 1;
  };
  const edgeOfPlanar = new Array<number>(edges.length).fill(-1);
  const chains: { halves: number[]; closed: boolean }[] = [];
  edges.forEach((e, i) => {
    if (e.virtual || edgeOfPlanar[i] >= 0) return;
    const h0 = 2 * i;
    let start = h0, closed = false;
    for (let k = 0; ; k++) {
      if (k > limit) throw internal(`chain through edge ${i} does not end`);
      const p = prev(start);
      if (p < 0) break;
      if (p === h0) { closed = true; break; }
      start = p;
    }
    const hs = [start];
    for (let k = 0; ; k++) {
      if (k > limit) throw internal(`chain through edge ${i} does not end`);
      const n = cont(hs[hs.length - 1]);
      if (n < 0 || n === start) break;
      hs.push(n);
    }
    for (const h of hs) {
      if (edgeOfPlanar[half[h].edge] >= 0) throw internal(`planar edge ${half[h].edge} in two chains`);
      edgeOfPlanar[half[h].edge] = chains.length;
    }
    chains.push({ halves: hs, closed });
  });

  // Dangling: iterative degree-1 peeling of the torus graph of geometric edges.
  const dangling = chains.map(() => false);
  const degLeft = outs.map(o => o.length);
  const incident: number[][] = vertices.map(() => []);
  const ends = chains.map(ch => [tv[half[ch.halves[0]].origin], endV(ch.halves[ch.halves.length - 1])] as const);
  chains.forEach((ch, k) => { if (!ch.closed) { incident[ends[k][0]].push(k); incident[ends[k][1]].push(k); } });
  const queue = vertices.map((_, c) => c).filter(c => isReal(c) && degLeft[c] === 1);
  for (let qi = 0; qi < queue.length; qi++) {
    const c = queue[qi];
    if (degLeft[c] !== 1) continue;
    const k = incident[c].find(j => !dangling[j]);
    if (k === undefined) continue;
    dangling[k] = true;
    for (const w of ends[k]) degLeft[w]--;
    for (const w of ends[k]) if (w !== c && degLeft[w] === 1) queue.push(w);
  }

  const tEdges: TorusEdge[] = chains.map((ch, id) => {
    const pieces = ch.halves.map(h => ({ edge: half[h].edge, reversed: half[h].reversed }));
    const strokes: string[] = [];
    for (const h of ch.halves) {
      const e = edges[half[h].edge];
      for (const s of [e.stroke, ...e.mergedFrom]) if (!strokes.includes(s)) strokes.push(s);
    }
    const lens = ch.halves.map(h => length(curveOf(h)));
    const total = lens.reduce((x, y) => x + y, 0);
    let s = total / 2, k = 0;
    while (k + 1 < lens.length && s > lens[k]) { s -= lens[k]; k++; }
    const c = curveOf(ch.halves[k]), rev = half[ch.halves[k]].reversed;
    const u = lens[k] > 0 ? Math.min(1, Math.max(0, s / lens[k])) : 0.5;
    const t = c.kind === 'seg' ? (rev ? 1 - u : u) : rev ? c.t1 - u * (c.t1 - c.t0) : c.t0 + u * (c.t1 - c.t0);
    const mid = pointAt(c, t), tan = tangentAt(c, t, rev);
    const first = curveOf(ch.halves[0]);
    const e: TorusEdge = {
      id, pieces, strokes, closed: ch.closed,
      left: tfOfHalf(ch.halves[0]), right: tfOfHalf(ch.halves[0] ^ 1), dangling: dangling[id],
      kind: first.kind, lengthMm: total, midpoint: [nz(mid[0]), nz(mid[1])], midTangent: [nz(tan[0]), nz(tan[1])],
    };
    if (first.kind === 'arc') { e.radius = first.r; e.centre = [nz(first.c[0]), nz(first.c[1])]; }
    return e;
  });

  // 5. Torus boundary walks: cycles, perimeter, corners.
  const tnext = (h: number): number => {
    let n = half[h].next;
    for (let k = 0; isVirtual(n); k++) {
      if (k > limit || match[n] < 0) throw internal(`no real half-edge after ${h}`);
      n = half[match[n]].next;
    }
    return n;
  };
  const cornerAngle = (g: number, n: number): number => {
    const tin = endTan(g), tout = startTan(n);
    const w: Vec2 = [-tin[0], -tin[1]];
    const cr = cross(tout, w), dt = dot(tout, w);
    if (Math.abs(cr) < SMOOTH_CROSS && dt > 0) {
      // Tangent rays: the one curving further left is just CCW of the other. The face spans
      // CCW from the outgoing ray to the reversed incoming one: a cusp (0°) or all round (360°).
      return -curv(g) > curv(n) + curvTol ? 0 : 360;
    }
    let a = Math.atan2(cr, dt);
    if (a < 0) a += TAU;
    return (a * 180) / Math.PI;
  };
  const cycles = new Array<number>(nf).fill(0);
  const perimeter = new Array<number>(nf).fill(0);
  const degrees: number[][] = parts.map(() => []);
  const minAngle = new Array<number>(nf).fill(360);
  const corners: { at: Vec2; angleDeg: number }[][] = parts.map(() => []);
  const hasCorner = new Array<boolean>(nf).fill(false);
  const seen = new Array<boolean>(half.length).fill(false);
  for (let h = 0; h < half.length; h++) {
    if (isVirtual(h)) continue;
    const f = tfOfHalf(h);
    if (!dangling[edgeOfPlanar[half[h].edge]]) perimeter[f] += length(curveOf(h));
    if (seen[h]) continue;
    cycles[f]++;
    let g = h;
    for (let k = 0; ; k++) {
      if (k > limit) throw internal(`boundary walk from ${h} does not close`);
      seen[g] = true;
      const n = tnext(g);
      const c = tv[half[n].origin];
      if (isReal(c)) {
        degrees[f].push(outs[c].length);
        const deg = cornerAngle(g, n), at = vertices[half[n].origin].p;
        minAngle[f] = Math.min(minAngle[f], deg);
        corners[f].push({ at: [nz(at[0]), nz(at[1])], angleDeg: nz(deg) });
        hasCorner[f] = true;
      }
      if (n === h) break;
      if (seen[n]) throw internal(`boundary walk from ${h} re-enters at ${n}`);
      g = n;
    }
  }

  // 6. Unwrapped boundary rings of a set of part instances (planar face + offset). Virtual
  // half-edges are skipped where their partner instance is in the set and kept (as caps) where
  // it is not.
  const halvesOf: number[][] = P.faces.map(() => []);
  half.forEach((_, i) => { if (faceOfHalf[i] >= 0) halvesOf[faceOfHalf[i]].push(i); });
  const partner = (n: number, o: IVec): [number, IVec] => {
    const d = PARTNER[edges[half[n].edge].virtual as Side];
    return [match[n], [o[0] + d[0], o[1] + d[1]]];
  };
  const ringsOf = (inst: { pf: number; o: IVec }[]): Vec2[][] => {
    const key = (pf: number, o: IVec) => `${pf},${o[0]},${o[1]}`;
    const inSet = new Set(inst.map(i => key(i.pf, i.o)));
    const glued = (n: number, o: IVec): boolean => { const [m, o2] = partner(n, o); return inSet.has(key(faceOfHalf[m], o2)); };
    const done = new Set<string>();
    const rings: Vec2[][] = [];
    for (const { pf, o } of inst) {
      for (const h of halvesOf[pf]) {
        if ((isVirtual(h) && glued(h, o)) || done.has(key(h, o))) continue;
        const ring: Vec2[] = [];
        let g = h, go = o;
        for (let k = 0; ; k++) {
          if (k > limit * inst.length) throw internal('unwrapped ring does not close');
          done.add(key(g, go));
          const sh = mmOf(domain, go);
          const pts = flatten(curveOf(g), flatMm);
          if (half[g].reversed) pts.reverse();
          for (let j = 0; j + 1 < pts.length; j++) ring.push([pts[j][0] + sh[0], pts[j][1] + sh[1]]);
          let n = half[g].next, no = go;
          for (let j = 0; isVirtual(n) && glued(n, no); j++) {
            if (j > limit) throw internal('unwrapped ring does not close');
            const [m, o2] = partner(n, no);
            n = half[m].next; no = o2;
          }
          g = n; go = no;
          if (g === h && go[0] === o[0] && go[1] === o[1]) break;
          if (done.has(key(g, go))) throw internal('unwrapped ring re-enters');
        }
        rings.push(ring);
      }
    }
    return rings;
  };
  const widthOf = (rings: Vec2[][], normals: Vec2[]): number => {
    if (rings.length === 0) return 0;
    let best = 0, bestA = -Infinity;
    rings.forEach((r, i) => { const a = shoelace(r); if (a > bestA) { bestA = a; best = i; } });
    const poly = [rings[best], ...rings.filter((_, i) => i !== best)];
    return nz(2 * Math.max(0, inradius(poly, normals, flatMm)));
  };
  /**
   * Shortest neck of an unwrapped instance set (see neck.ts), if under `cap`; otherwise `cap`. Its
   * boundary curves are the real half-edges of the instances, exact and translated by each
   * instance's offset; one end of a neck lies on a `base` instance. Chords must stay inside the set:
   * every real edge and every cap (a virtual half-edge whose partner is not in the set) blocks them.
   */
  const neckOf = (inst: { pf: number; o: IVec; base: boolean }[], cap: number): number => {
    const key = (pf: number, o: IVec) => `${pf},${o[0]},${o[1]}`;
    const inSet = new Set(inst.map(i => key(i.pf, i.o)));
    const base: Bound[] = [], all: Bound[] = [], blockers: Curve[] = [];
    const blocked = new Set<string>();
    for (const { pf, o, base: isBase } of inst) {
      const sh = mmOf(domain, o);
      for (const h of halvesOf[pf]) {
        const virtual = isVirtual(h);
        if (virtual) { const [m, o2] = partner(h, o); if (inSet.has(key(faceOfHalf[m], o2))) continue; }
        const c = translate(curveOf(h), sh);
        const ek = `${half[h].edge},${o[0]},${o[1]}`;
        if (!blocked.has(ek)) { blocked.add(ek); blockers.push(c); }
        if (virtual) continue;
        const rev = half[h].reversed;
        const b: Bound = { c, rev, realStart: isReal(tv[half[rev ? h ^ 1 : h].origin]), realEnd: isReal(tv[half[rev ? h : h ^ 1].origin]) };
        all.push(b);
        if (isBase) base.push(b);
      }
    }
    return shortestNeck(base, all, blockers, domain.tolMm, cap);
  };
  /** Unit normals of the face's straight real edges (deduplicated up to sign), plus `extra`. */
  const straightNormals = (ps: { planarFace: number }[], extra: Vec2[]): Vec2[] => {
    const out: Vec2[] = [...extra];
    for (const p of ps) {
      for (const h of halvesOf[p.planarFace]) {
        const c = curveOf(h);
        if (isVirtual(h) || c.kind !== 'seg') continue;
        const d = [c.b[0] - c.a[0], c.b[1] - c.a[1]], L = Math.hypot(d[0], d[1]);
        if (!(L > 0)) continue;
        const n: Vec2 = [-d[1] / L, d[0] / L];
        if (!out.some(q => Math.abs(cross(q, n)) < SMOOTH_CROSS)) out.push(n);
      }
    }
    return out;
  };

  // 7. Faces.
  const lenA = Math.hypot(A[0], A[1]), lenB = Math.hypot(B[0], B[1]);
  const faces: TorusFace[] = parts.map((ps, id) => {
    const w = wraps[id];
    const area = ps.reduce((s, p) => s + P.faces[p.planarFace].areaMm2, 0);

    // Exact moments of the unwrapped parts, about O.
    const m = zeroMoments();
    for (const p of ps) {
      const off = mmOf(domain, p.offset);
      const shift: Vec2 = [off[0] - O[0], off[1] - O[1]];
      for (const h of halvesOf[p.planarFace]) addCurve(m, curveOf(h), half[h].reversed, shift);
    }
    const cx = m.x / m.a, cy = m.y / m.a;
    const centroid: Vec2 = [nz(O[0] + cx), nz(O[1] + cy)];
    const axis = w.length === 1 ? wrapAxis(mmOf(domain, w[0])) : w.length === 0 ? momentAxis(m) : 0;

    // Width: polylabel on the unwrapped rings, then the shortest neck on the same instances' exact curves.
    let minWidthMm: number;
    if (w.length === 2 && cycles[id] === 0) minWidthMm = Math.min(lenA, lenB); // no real boundary: the whole torus
    else {
      const base = ps.map(p => ({ pf: p.planarFace, o: [p.offset[0], p.offset[1]] as IVec, base: true }));
      let inst = base, normals: Vec2[] = [];
      if (w.length === 2) {
        // Holes (or slits) in a face that wraps both ways: measure on a 3 × 3 block of copies along
        // the two wrap vectors, so the middle copy is surrounded by its neighbours' holes. The block
        // is a subset of the unwrapped face, so this never reads wider than the truth.
        inst = [];
        for (let k = -1; k <= 1; k++) for (let l = -1; l <= 1; l++) {
          for (const b of base) inst.push({ pf: b.pf, o: [b.o[0] + k * w[0][0] + l * w[1][0], b.o[1] + k * w[0][1] + l * w[1][1]], base: k === 0 && l === 0 });
        }
      } else if (w.length === 1) {
        // Enough copies along the wrap that the caps sit beyond the widest disc of the middle copy.
        const W = mmOf(domain, w[0]), lw = Math.hypot(W[0], W[1]);
        let lo = Infinity, hi = -Infinity;
        for (const ring of ringsOf(base)) for (const q of ring) { const v = cross(W, q) / lw; lo = Math.min(lo, v); hi = Math.max(hi, v); }
        const M = Math.min(MAX_COPIES, Math.max(1, Math.ceil((hi - lo) / lw)));
        inst = [];
        for (let k = -M; k <= M; k++) for (const b of base) inst.push({ pf: b.pf, o: [b.o[0] + k * w[0][0], b.o[1] + k * w[0][1]], base: k === 0 });
        normals = [[-W[1] / lw, W[0] / lw]];
      }
      const inradiusWidth = widthOf(ringsOf(inst), straightNormals(ps, normals));
      minWidthMm = nz(Math.min(inradiusWidth, neckOf(inst, inradiusWidth)));
    }

    const interiorPoint = cycles[id] === 0
      ? [O[0] + 0.5 * A[0] + 0.5 * B[0], O[1] + 0.5 * A[1] + 0.5 * B[1]] as Vec2
      : scanlinePoint(P, halvesOf, largestPart(P, ps), flatMm);

    return {
      id, parts: ps, areaMm2: area, perimeterMm: nz(perimeter[id]),
      holeCount: cycles[id] - (w.length === 0 ? 1 : w.length === 1 ? 2 : 0),
      wraps: w, centroid, principalAxisRad: nz(axis),
      minAngleDeg: hasCorner[id] ? nz(minAngle[id]) : 180, corners: corners[id], minWidthMm,
      boundaryDegrees: [...degrees[id]].sort((x, y) => x - y),
      interiorPoint: [nz(interiorPoint[0]), nz(interiorPoint[1])],
    };
  });

  const closedCount = chains.filter(c => c.closed).length;
  return { faces, edges: tEdges, realVertices, eulerVertexCount: realVertices.length + closedCount };
}

// ---------------------------------------------------------------------------------------------
// Inradius

/** Signed distance from p to the even–odd polygon (positive inside), on its straight edges. */
function polygonDistance(poly: Vec2[][], p: Vec2): number {
  let inside = false, d2 = Infinity;
  for (const ring of poly) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside;
      const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
      let t = L2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = a[0] + t * dx - p[0], ey = a[1] + t * dy - p[1];
      d2 = Math.min(d2, ex * ex + ey * ey);
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(d2);
}

/**
 * Inscribed radius of poly (polylabel's distance) to within `precision`, never above the true
 * value. polylabel at full precision subdivides every equally good centre down to `precision`,
 * so a face whose best centres form a ridge (a strip or long brick between parallel edges) costs
 * ridge length / precision. A cheaper certificate settles those faces:
 * - Upper bound U: every inscribed disc lies in the hull of the rings, so its diameter is at most
 *   the rings' projected width along any direction; take the least over `normals`.
 * - Lower bound: a real distance at a candidate point. First the midpoints of the inside
 *   intervals of the narrowest projection's mid-line (for a strip or brick, the middle of its
 *   ridge), which costs one pass over the rings whatever the face's width. Then, only for faces
 *   wide enough that it stays cheap (U/64 > precision), polylabel's point at precision U/64, also
 *   moved onto that mid-line.
 * If a lower bound reaches U − precision/2, the width (2 × radius) is within `precision` of the
 * optimum — tighter than polylabel's own guarantee. Otherwise polylabel runs at full precision,
 * as before.
 */
function inradius(poly: Vec2[][], normals: Vec2[], precision: number): number {
  let U = Infinity, n: Vec2 = [0, 1], mid = 0;
  for (const c of normals) {
    let lo = Infinity, hi = -Infinity;
    for (const ring of poly) for (const q of ring) { const v = dot(c, q); if (v < lo) lo = v; if (v > hi) hi = v; }
    if ((hi - lo) / 2 < U) { U = (hi - lo) / 2; n = c; mid = (lo + hi) / 2; }
  }
  if (U < Infinity) {
    const enough = U - precision / 2;
    const u: Vec2 = [-n[1], n[0]];
    const onMid = (s: number): Vec2 => [mid * n[0] + s * u[0], mid * n[1] + s * u[1]];
    // Mid-line crossings (half-open, as the even–odd test), paired into inside intervals.
    const ss: number[] = [];
    for (const ring of poly) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j], b = ring[i];
        const sa = dot(n, a) - mid, sb = dot(n, b) - mid;
        if ((sa > 0) === (sb > 0)) continue;
        const t = sa / (sa - sb);
        ss.push(dot(u, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]));
      }
    }
    ss.sort((x, y) => x - y);
    const spans: [number, number][] = [];
    for (let i = 0; i + 1 < ss.length; i += 2) spans.push([ss[i], ss[i + 1]]);
    spans.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]) || x[0] - y[0]);
    for (const [a, b] of spans) {
      const d = polygonDistance(poly, onMid((a + b) / 2));
      if (d >= enough) return d;
    }
    if (U / COARSE_STEPS > precision) {
      const coarse = polylabel(poly, U / COARSE_STEPS);
      if (coarse.distance >= enough) return coarse.distance;
      const d = polygonDistance(poly, onMid(dot(u, [coarse[0], coarse[1]])));
      if (d >= enough) return d;
    }
  }
  return polylabel(poly, precision).distance;
}

// ---------------------------------------------------------------------------------------------
// Interior point

function largestPart(P: Planar, ps: { planarFace: number }[]): number {
  let best = ps[0].planarFace;
  for (const p of ps) if (P.faces[p.planarFace].areaMm2 > P.faces[best].areaMm2) best = p.planarFace;
  return best;
}

/**
 * A robustly interior point of planar face pf: the horizontal line at the middle of the tallest
 * gap between consecutive vertex / arc-extremum y-values crosses the face's boundary curves
 * transversally and away from vertices; the midpoint of the widest inside interval is returned.
 */
function scanlinePoint(P: Planar, halvesOf: number[][], pf: number, flatMm: number): Vec2 {
  const curves = halvesOf[pf].map(h => P.edges[P.half[h].edge].curve);
  const ys: number[] = [];
  for (const c of curves) {
    ys.push(pointAt(c, startOf(c))[1], pointAt(c, endOf(c))[1]);
    if (c.kind === 'arc') {
      for (const [th, y] of [[Math.PI / 2, c.c[1] + c.r], [(3 * Math.PI) / 2, c.c[1] - c.r]] as const) {
        if (isFull(c) || modTau(th - c.t0) <= c.t1 - c.t0) ys.push(y);
      }
    }
  }
  ys.sort((a, b) => a - b);
  let gap = -1, y = ys[0];
  for (let i = 0; i + 1 < ys.length; i++) if (ys[i + 1] - ys[i] > gap) { gap = ys[i + 1] - ys[i]; y = (ys[i] + ys[i + 1]) / 2; }

  const xs: number[] = [];
  for (const c of curves) {
    if (c.kind === 'seg') {
      if ((c.a[1] < y) !== (c.b[1] < y)) xs.push(c.a[0] + ((y - c.a[1]) * (c.b[0] - c.a[0])) / (c.b[1] - c.a[1]));
      continue;
    }
    const dy = y - c.c[1];
    if (Math.abs(dy) >= c.r) continue;
    const dx = Math.sqrt(c.r * c.r - dy * dy);
    for (const sx of [-1, 1]) if (isFull(c) || modTau(Math.atan2(dy, sx * dx) - c.t0) <= c.t1 - c.t0) xs.push(c.c[0] + sx * dx);
  }
  xs.sort((a, b) => a - b);
  let best = -1, x = 0;
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > best) { best = xs[i + 1] - xs[i]; x = (xs[i] + xs[i + 1]) / 2; }
  if (best > 0) return [x, y];
  // Not reachable for a face with positive area; fall back to the pole of its flattened rings.
  const f = P.faces[pf];
  const p = polylabel([f.ring, ...f.holes], flatMm);
  return [p[0], p[1]];
}

// ---------------------------------------------------------------------------------------------
// Point location

interface PlanarIndex { halves: number[][]; boxes: [Vec2, Vec2][] }
const planarIndex = new WeakMap<Planar, PlanarIndex>();
const faceIndex = new WeakMap<Torus, number[]>();

/** Half-edges and exact bounding box of every planar face, cached per arrangement. */
function indexOf(P: Planar): PlanarIndex {
  let ix = planarIndex.get(P);
  if (ix) return ix;
  const halves: number[][] = P.faces.map(() => []);
  const boxes: [Vec2, Vec2][] = P.faces.map((): [Vec2, Vec2] => [[Infinity, Infinity], [-Infinity, -Infinity]]);
  P.half.forEach((h, i) => {
    const f = P.faceOfHalf[i];
    if (f < 0) return;
    halves[f].push(i);
    const [lo, hi] = bbox(P.edges[h.edge].curve);
    const b = boxes[f];
    b[0] = [Math.min(b[0][0], lo[0]), Math.min(b[0][1], lo[1])];
    b[1] = [Math.max(b[1][0], hi[0]), Math.max(b[1][1], hi[1])];
  });
  ix = { halves, boxes };
  planarIndex.set(P, ix);
  return ix;
}

/**
 * The torus face containing pMm (any period copy). pMm is reduced into F modulo A and B, then
 * pulled SIDE_NUDGE·tolMm inside F if it lies on or next to one of F's sides or corners: those
 * sides are virtual (glued), so a point on them is inside a face, but the winding test is
 * undefined on a boundary. The nudge is shorter than tolMm, so it cannot cross a real edge that
 * is more than tolMm away. The test is exact: a planar face contains q when the winding number of
 * its boundary (outer cycle CCW, holes CW) around q is 1, on the true curves. Task 5's flattened
 * `pointInFace` misjudges points in faces narrower than about flatMm (crescents between nearly
 * tangent arcs); it is kept only as the fallback for points on an edge.
 *
 * −1 means pMm lies on (within about tolMm of) a real edge or vertex, where no single face owns
 * it; such a point may also locate to one of the faces it touches. Any point farther than tolMm
 * from every real edge, F's sides and corners included, locates to its face.
 */
export function locateFace(domain: Domain, P: Planar, T: Torus, pMm: Vec2): number {
  const { O, A, B, tolMm } = domain;
  const det = cross(A, B);
  const r: Vec2 = [pMm[0] - O[0], pMm[1] - O[1]];
  let al = cross(r, B) / det, be = cross(A, r) / det;
  al -= Math.floor(al);
  be -= Math.floor(be);
  // Keep the point SIDE_NUDGE·tolMm (measured across the side) inside F.
  const nA = (SIDE_NUDGE * tolMm * Math.hypot(B[0], B[1])) / Math.abs(det); // in fractions of A
  const nB = (SIDE_NUDGE * tolMm * Math.hypot(A[0], A[1])) / Math.abs(det); // in fractions of B
  al = Math.min(Math.max(al, nA), 1 - nA);
  be = Math.min(Math.max(be, nB), 1 - nB);
  let faceOf = faceIndex.get(T);
  if (!faceOf) {
    faceOf = new Array<number>(P.faces.length).fill(-1);
    for (const f of T.faces) for (const p of f.parts) faceOf[p.planarFace] = f.id;
    faceIndex.set(T, faceOf);
  }
  const { halves, boxes } = indexOf(P);
  // The reduced point may sit on F's side by rounding: try the neighbouring copies too.
  const copies: Vec2[] = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]].map(([da, db]) => {
    const a = al + da, b = be + db;
    return [O[0] + a * A[0] + b * B[0], O[1] + a * A[1] + b * B[1]];
  });
  for (const q of copies) {
    for (const f of P.faces) {
      const [lo, hi] = boxes[f.id];
      if (q[0] < lo[0] - tolMm || q[0] > hi[0] + tolMm || q[1] < lo[1] - tolMm || q[1] > hi[1] + tolMm) continue;
      let sum = 0;
      for (const h of halves[f.id]) sum += subtended(P.edges[P.half[h].edge].curve, P.half[h].reversed, q);
      if (Math.round(sum / TAU) === 1) return faceOf[f.id];
    }
  }
  for (const q of copies) for (const f of P.faces) if (pointInFace(P, f.id, q)) return faceOf[f.id];
  return -1;
}
