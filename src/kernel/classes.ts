// Edge roles, physical pieces, symmetry, congruence classes.
//
// Task 6 glued the arrangement into a torus. Here the torus is read as a pattern: which edges are
// grooves or inlays, which faces form one physical piece, which isometries of the plane map the
// drawn arrangement onto itself, and which faces and edges those isometries make congruent.
//
// Conventions
// - Roles follow splits (spec §12.5). A role covers the span its edge had when it was assigned:
//   the span an erasure with the same ref would pick (instantiate.ts' spanOf: its stroke's curve
//   nearest `fromLattice(near)` within ¼ minCellMm, between neighbouring cuts) in the recipe as it
//   stood at the role's seq s: strokes with seq < s and erasures with seq ≤ s (no seq: +∞ on roles
//   and erasures, 0 on strokes; so an unstamped role sees every stroke and erasure, and an erasure
//   sharing the role's seq, which only normalisation of two unstamped ones produces, came first).
//   Old resolutions are cached per distinct old recipe. Every current torus edge carrying the
//   stroke with a planar piece whose midpoint lies within POS_TOL × tolMm of the span (any period
//   copy) takes the role, so a later stroke that cuts the edge leaves every part with it, and a
//   later erasure removes only what it erased. A role that covers no current edge (unknown or far
//   stroke, a guide, or its whole span erased later) is a notice. Later roles in array order
//   override earlier ones.
// - Physical pieces reuse Task 6's gluing: torus faces already carry each planar face's period
//   offset, so a groove or inlay across planar edge e (planar faces f1, f2, offsets o1, o2 within
//   torus faces T1, T2) is the offset link offset(T2) − offset(T1) = o1 − o2 in a weighted
//   union-find over torus faces (torus.ts' OffsetUnionFind); a disagreement is a wrap.
// - Symmetries are x' = L·x + t in mm, L = [l00, l01, l10, l11] row-major. They are found on
//   geometric edges: (L, t) is accepted when every torus edge maps onto a torus edge of the same
//   kind, closedness, length and radius (within POS_TOL × tolMm): the mapped midpoint lies on it
//   (any period copy), the mapped mid-tangent is collinear with its tangent there, a mapped arc
//   centre coincides with its centre, and the mapped ends of an open edge are real vertices. An
//   isometry maps an open geometric edge's midpoint to the target's midpoint, so open edges are
//   looked up among the midpoints (stricter than "on the edge", same for true symmetries); closed
//   loops have no distinguished midpoint and are looked up by curve. Ends and centres are taken in
//   the midpoint's own period copy (the chain is unwrapped), so every test is modulo the period.
//   The identity is run through the same test as a self-check; failure is a notice.
// - Translations first: candidates are v − v0 over anchors v sharing v0's signature (v0 from the
//   rarest signature group). The translation lattice Λ is the period lattice plus the accepted
//   translations, built exactly in integer units of period/D and Gauss-reduced; a candidate
//   already in Λ needs no test.
// - Linear parts are the point group of Λ itself (every orthogonal map sending a reduced basis to
//   lattice vectors of the same lengths and angle): the 8 maps of D4 or 12 of D6 for square and
//   hexagonal Λ in any orientation, fewer for rectangular or oblique Λ. This is the brief's "D4 or
//   D6 maps with L(Λ) = Λ", without assuming the skeleton's axes. For each L the first accepted
//   t = v − L·v0 represents its coset t + Λ.
// - Vertexless straight loops only (parallel periodic lines): the pattern is invariant under every
//   translation along the lines, so Λ is the square lattice of side h aligned with them, h = the
//   spacing across the lines of the period and the accepted (foot point to foot point)
//   translations. Every element is a true symmetry, and the result does not depend on the period.
// - Classes are orbits under the accepted maps (translations and one per linear part, which with
//   the period generate the group). Each accepted map records where every edge goes and whether
//   its left face goes to the target's left or right face, so faces are classed through their
//   edges (every face has a boundary edge unless poured): exact, and no point location needed.
// - faceFold[f] is the index of the period's stabiliser of face f (its wrap lattice) in Λ's
//   stabiliser: 1 for faces that don't wrap. A wrapping torus face on a larger period is that many
//   copies of the pattern's own strip, so the variety hash divides per-face measures by it.
// - Output is JSON-lossless: no Infinity, NaN or −0, no undefined fields.

import { bbox, closestParam, pointAt, tangentAt, translate, type Curve } from './curves';
import { nearCurve, resolveStrokes, spanOf, type Domain, type Resolved } from './instantiate';
import type { Planar } from './planar';
import { momentAxis, OffsetUnionFind, partMoments, reduceLattice, wrapAxis, type Torus, type TorusEdge, type TorusFace } from './torus';
import type { EdgeRole, Geometry, Vec2 } from './types';

export interface Symmetry { linear: [number, number, number, number]; t: Vec2 }   // x' = L·x + t (mm)
export interface PhysicalPiece { id: number; faces: number[]; wraps: [number, number][]; principalAxisRad: number }
export interface Classified {
  edgeRoles: EdgeRole[];          // per torus edge, default 'joint'
  physicalPieces: PhysicalPiece[];
  faceClass: number[]; edgeClass: number[];
  symmetries: Symmetry[];         // all accepted, modulo the translation lattice; identity first
  translationBasis: [Vec2, Vec2]; // reduced basis of the true translation lattice (mm)
  rotationOrder: number;
  reflection: 'none' | 'glide' | 'mirror';   // 'mirror' if any pure reflection, else 'glide' if any glide
  poured: boolean;                // no real edges at all
  faceFold: number[];             // per face: [Stab_Λ : Stab_period], 1 unless the face wraps
  notices: string[];
}

type Lin = [number, number, number, number];
type IVec = [number, number];
interface Sym { L: Lin; t: Vec2 }

const POS_TOL = 4; // × tolMm: points this close are the same point (welding snaps by up to tolMm)
const TAN_MIN = 1e-9; // dimensionless bounds on the |cross| of unit tangents for collinearity
const TAN_MAX = 1e-2;
const UNIT_TOL = 1e-6; // dimensionless: orthogonality of L, near-integer lattice coordinates
const SNAP_TOL = 1e-9; // entries of L this close to 0, ±½, ±√2/2, ±√3/2, ±1 are snapped to them
const MAX_DENOM = 4096; // largest denominator tried for the translation lattice
const COPY_PAD = 1e-3; // fraction of F: point copies this far outside F are still looked up
const GRID_MAX = 16; // most lookup-grid cells along each side of F
const IDENTITY: Lin = [1, 0, 0, 1];
const SNAPS = [0, 0.5, Math.SQRT1_2, Math.sqrt(3) / 2, 1].flatMap(x => (x === 0 ? [0] : [x, -x]));

// ---------------------------------------------------------------------------------------------
// Small helpers

const add = (p: Vec2, q: Vec2): Vec2 => [p[0] + q[0], p[1] + q[1]];
const sub = (p: Vec2, q: Vec2): Vec2 => [p[0] - q[0], p[1] - q[1]];
const cross = (p: Vec2, q: Vec2): number => p[0] * q[1] - p[1] * q[0];
const dot = (p: Vec2, q: Vec2): number => p[0] * q[0] + p[1] * q[1];
const norm = (p: Vec2): number => Math.hypot(p[0], p[1]);
const nz = (x: number): number => x + 0; // −0 → 0 (JSON loses the sign of zero)
const nzv = (p: Vec2): Vec2 => [nz(p[0]), nz(p[1])];
const apply = (L: Lin, p: Vec2): Vec2 => [L[0] * p[0] + L[1] * p[1], L[2] * p[0] + L[3] * p[1]];
const detL = (L: Lin): number => L[0] * L[3] - L[1] * L[2];
const isIdentity = (L: Lin): boolean => L.every((x, i) => x === IDENTITY[i]);
const startOf = (c: Curve): number => (c.kind === 'seg' ? 0 : c.t0);
const endOf = (c: Curve): number => (c.kind === 'seg' ? 1 : c.t1);
/** Coordinates of v in the basis (u, w). */
const coords = (v: Vec2, u: Vec2, w: Vec2): Vec2 => { const d = cross(u, w); return [cross(v, w) / d, cross(u, v) / d]; };
const combo = (a: number, b: number, u: Vec2, w: Vec2): Vec2 => [a * u[0] + b * w[0], a * u[1] + b * w[1]];
/** v minus the lattice vector of (u, w) with rounded coordinates: v's offset from the lattice when it is near it. */
const residue = (v: Vec2, u: Vec2, w: Vec2): Vec2 => { const [a, b] = coords(v, u, w); return sub(v, combo(Math.round(a), Math.round(b), u, w)); };

function gcd(a: number, b: number): number {
  a = Math.abs(a); b = Math.abs(b);
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/** Generator of the discrete group pℤ + qℤ (p, q commensurate), to within tol; 0 if not found. */
function tgcd(p: number, q: number, tol: number): number {
  p = Math.abs(p); q = Math.abs(q);
  for (let k = 0; k < 64; k++) {
    if (q <= tol) return p;
    const r = Math.abs(p - Math.round(p / q) * q);
    p = q; q = r;
  }
  return 0;
}

class UnionFind {
  private parent: number[];
  constructor(n: number) { this.parent = Array.from({ length: n }, (_, i) => i); }
  find(x: number): number {
    while (this.parent[x] !== x) { this.parent[x] = this.parent[this.parent[x]]; x = this.parent[x]; }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
  /** Class ids 0, 1, … in order of each class's lowest member. */
  labels(n: number): number[] {
    const id = new Map<number, number>();
    return Array.from({ length: n }, (_, i) => { const r = this.find(i); if (!id.has(r)) id.set(r, id.size); return id.get(r)!; });
  }
}

function snapLin(L: Lin): Lin {
  return L.map(x => { for (const s of SNAPS) if (Math.abs(x - s) <= SNAP_TOL) return nz(s); return nz(x); }) as Lin;
}

/**
 * The point group of the lattice with reduced basis (u, w): every orthogonal L with L·u, L·w
 * lattice vectors of the lengths of u, w and their angle. Identity first, then rotations by
 * increasing angle, then reflections by increasing angle of L·(1, 0).
 */
function pointGroup(u: Vec2, w: Vec2, pos: number): Lin[] {
  const nu = norm(u), nw = norm(w), uw = dot(u, w), d = cross(u, w);
  const vs: Vec2[] = [];
  for (let m = -2; m <= 2; m++) for (let n = -2; n <= 2; n++) if (m !== 0 || n !== 0) vs.push(combo(m, n, u, w));
  const U = vs.filter(v => Math.abs(norm(v) - nu) <= pos), W = vs.filter(v => Math.abs(norm(v) - nw) <= pos);
  const out: Lin[] = [];
  for (const u2 of U) {
    for (const w2 of W) {
      if (Math.abs(dot(u2, w2) - uw) > pos * (nu + nw)) continue;
      const L = snapLin([
        (u2[0] * w[1] - w2[0] * u[1]) / d, (w2[0] * u[0] - u2[0] * w[0]) / d,
        (u2[1] * w[1] - w2[1] * u[1]) / d, (w2[1] * u[0] - u2[1] * w[0]) / d,
      ]);
      const ortho = Math.abs(L[0] * L[0] + L[2] * L[2] - 1) <= UNIT_TOL && Math.abs(L[1] * L[1] + L[3] * L[3] - 1) <= UNIT_TOL && Math.abs(L[0] * L[1] + L[2] * L[3]) <= UNIT_TOL;
      if (ortho && !out.some(M => M.every((x, i) => Math.abs(x - L[i]) <= UNIT_TOL))) out.push(L);
    }
  }
  const angle = (L: Lin): number => { const a = Math.atan2(L[2], L[0]); return a < -SNAP_TOL ? a + 2 * Math.PI : Math.max(0, a); };
  return out.sort((x, y) => (detL(y) > 0 ? 1 : 0) - (detL(x) > 0 ? 1 : 0) || angle(x) - angle(y));
}

/** Basis vector with its first clearly non-zero component positive. */
function canonical(v: Vec2, tol: number): Vec2 {
  return v[0] < -tol || (Math.abs(v[0]) <= tol && v[1] < 0) ? nzv([-v[0], -v[1]]) : nzv(v);
}

// ---------------------------------------------------------------------------------------------
// Roles

function resolveRoles(g: Geometry, domain: Domain, P: Planar, T: Torus, resolved: Resolved[] | undefined, notices: string[]): EdgeRole[] {
  const roles: EdgeRole[] = T.edges.map(() => 'joint');
  if (g.roles.length === 0) return roles;
  const pos = POS_TOL * domain.tolMm;
  // The strokes as they stood at seq s, cached per distinct old recipe (both filters are monotone in s).
  const oldStrokes = new Map<string, Resolved[]>();
  const strokesAt = (s: number): Resolved[] => {
    const strokes = g.strokes.filter(x => (x.seq ?? 0) < s), erasures = g.erasures.filter(x => (x.seq ?? Infinity) <= s);
    const key = `${strokes.length},${erasures.length}`;
    if (!oldStrokes.has(key)) {
      const whole = strokes.length === g.strokes.length && erasures.length === g.erasures.length;
      oldStrokes.set(key, whole && resolved ? resolved : resolveStrokes({ ...g, strokes, erasures }).resolved);
    }
    return oldStrokes.get(key)!;
  };
  g.roles.forEach((r, k) => {
    const span = spanOf(g, strokesAt(r.at.seq ?? Infinity), r.at);
    let hit = false;
    if (span) {
      for (const e of T.edges) {
        if (!e.strokes.includes(r.at.stroke)) continue;
        if (!e.pieces.some(pc => { const c = P.edges[pc.edge].curve; return nearCurve(span, pointAt(c, (startOf(c) + endOf(c)) / 2), pos, domain); })) continue;
        roles[e.id] = r.role;
        hit = true;
      }
    }
    if (!hit) notices.push(`role ${k}: no edge near [${r.at.near[0]}, ${r.at.near[1]}] on ${r.at.stroke}`);
  });
  return roles;
}

// ---------------------------------------------------------------------------------------------
// Physical pieces

function physicalPieces(domain: Domain, P: Planar, T: Torus, roles: EdgeRole[]): PhysicalPiece[] {
  const faceOf: number[] = [], offOf: IVec[] = [];
  for (const f of T.faces) for (const p of f.parts) { faceOf[p.planarFace] = f.id; offOf[p.planarFace] = p.offset; }
  const uf = new OffsetUnionFind(T.faces.length);
  T.edges.forEach((e, k) => {
    if (roles[k] === 'joint') return;
    for (const pc of e.pieces) {
      const f1 = P.faceOfHalf[2 * pc.edge], f2 = P.faceOfHalf[2 * pc.edge + 1];
      if (f1 < 0 || f2 < 0) continue;
      const o1 = offOf[f1], o2 = offOf[f2];
      uf.union(faceOf[f1], faceOf[f2], [o1[0] - o2[0], o1[1] - o2[1]]);
    }
  });
  const groups = new Map<number, number[]>();
  for (const f of T.faces) {
    const r = uf.find(f.id);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(f.id);
  }
  return [...groups.entries()].map(([root, faces], id): PhysicalPiece => {
    const wraps = reduceLattice([...uf.conflicts[root], ...faces.flatMap(f => T.faces[f].wraps)], domain) as [number, number][];
    let axis: number;
    if (wraps.length === 2) axis = 0;
    else if (wraps.length === 1) axis = wrapAxis(combo(wraps[0][0], wraps[0][1], domain.A, domain.B));
    else if (faces.length === 1) axis = T.faces[faces[0]].principalAxisRad;
    else {
      const parts = faces.flatMap(f => T.faces[f].parts.map(p => ({ planarFace: p.planarFace, offset: [p.offset[0] + uf.pot[f][0], p.offset[1] + uf.pot[f][1]] as [number, number] })));
      axis = momentAxis(partMoments(domain, P, parts));
    }
    return { id, faces, wraps, principalAxisRad: nz(axis) };
  });
}

// ---------------------------------------------------------------------------------------------
// Symmetry

interface EdgeInfo { mid: Vec2; tan: Vec2; ends: [Vec2, Vec2] | null; centre: Vec2 | null }
interface Slot { pe: number; curve: Curve; lo: Vec2; hi: Vec2 } // fractional bbox in F's (A, B) coordinates
interface Sig { deg: number; items: [number, number][] } // incident (kind 0 seg / 1 arc, radius) pairs, sorted
interface Anchor { p: Vec2; sig: Sig }

interface SymResult {
  symmetries: Sym[]; basis: [Vec2, Vec2]; faceClass: number[]; edgeClass: number[]; faceFold: number[]; poured: boolean;
}

function analyse(domain: Domain, P: Planar, T: Torus, notices: string[]): SymResult {
  const { O, A, B, tolMm } = domain;
  const pos = POS_TOL * tolMm;
  const periodOf = (v: Vec2): Vec2 => { const [a, b] = coords(v, A, B); return combo(Math.round(a), Math.round(b), A, B); };
  const reducedPeriod = (): [Vec2, Vec2] => {
    const [p, q] = reduceLattice([[1, 0], [0, 1]], domain);
    return [nzv(combo(p[0], p[1], A, B)), nzv(combo(q[0], q[1], A, B))];
  };
  const foldOf = (f: TorusFace, basis: [Vec2, Vec2]): number => {
    if (f.wraps.length === 0) return 1;
    const [u, w] = basis;
    if (f.wraps.length === 2) {
      const q = Math.abs(cross(combo(f.wraps[0][0], f.wraps[0][1], A, B), combo(f.wraps[1][0], f.wraps[1][1], A, B))) / Math.abs(cross(u, w));
      return Math.abs(q - Math.round(q)) <= UNIT_TOL ? Math.max(1, Math.round(q)) : nz(q);
    }
    const [a, b] = coords(combo(f.wraps[0][0], f.wraps[0][1], A, B), u, w);
    const ra = Math.round(a), rb = Math.round(b);
    if (Math.abs(a - ra) <= UNIT_TOL && Math.abs(b - rb) <= UNIT_TOL) return Math.max(1, gcd(ra, rb));
    if (Math.abs(b) <= UNIT_TOL) return nz(Math.abs(a));
    if (Math.abs(a) <= UNIT_TOL) return nz(Math.abs(b));
    return 1;
  };

  // Poured: no real edges. The full point group of the period lattice, one class.
  if (T.edges.length === 0) {
    const basis = reducedPeriod();
    return {
      symmetries: pointGroup(basis[0], basis[1], pos).map(L => ({ L, t: [0, 0] })),
      basis, faceClass: T.faces.map(() => 0), edgeClass: [], faceFold: T.faces.map(f => foldOf(f, basis)), poured: true,
    };
  }

  // Edge data in each edge's midpoint copy.
  const torusOf: number[] = [], reversedOf: boolean[] = [];
  T.edges.forEach(e => { for (const pc of e.pieces) { torusOf[pc.edge] = e.id; reversedOf[pc.edge] = pc.reversed; } });
  const infos: EdgeInfo[] = T.edges.map(e => {
    const shifts: Vec2[] = [];
    let prevEnd: Vec2 | null = null;
    let best = 0, bestD = Infinity;
    const ends: Vec2[] = [];
    e.pieces.forEach((pc, k) => {
      const c = P.edges[pc.edge].curve;
      const s = pointAt(c, pc.reversed ? endOf(c) : startOf(c)), en = pointAt(c, pc.reversed ? startOf(c) : endOf(c));
      shifts.push(prevEnd ? add(shifts[k - 1], periodOf(sub(prevEnd, s))) : [0, 0]);
      prevEnd = en;
      if (k === 0) ends[0] = s;
      ends[1] = en;
      const d = closestParam(c, e.midpoint).dist;
      if (d < bestD) { bestD = d; best = k; }
    });
    const frame = shifts[best], last = shifts[shifts.length - 1];
    const cm = P.edges[e.pieces[best].edge].curve;
    return {
      mid: e.midpoint, tan: e.midTangent,
      ends: e.closed ? null : [sub(add(ends[0], shifts[0]), frame), sub(add(ends[1], last), frame)],
      centre: cm.kind === 'arc' ? cm.c : null,
    };
  });

  // Lookups modulo the period, bucketed on a G × G grid in F's (A, B) coordinates: real vertices
  // and open edges' midpoints (reduced into [0, 1)², looked up with wrap-around), and the planar
  // pieces of closed loops (by padded bbox).
  const frac = (p: Vec2): Vec2 => coords(sub(p, O), A, B);
  const wrap01 = (x: number): number => { const y = x - Math.floor(x); return y >= 1 ? 0 : y; };
  /** Points modulo the period on a G × G grid; `find` returns the first i with q ≡ pts[i] (within pos) passing `ok`. */
  const padF = (2 * pos * Math.max(norm(A), norm(B))) / Math.abs(cross(A, B)); // pos, as a fraction of F (upper bound)
  const pointGrid = (pts: Vec2[]) => {
    const G = Math.max(1, Math.min(GRID_MAX, Math.ceil(Math.sqrt(pts.length))));
    const pad = padF * G;
    const cells: number[][] = Array.from({ length: G * G }, () => []);
    pts.forEach((p, i) => { const f = frac(p); cells[Math.min(G - 1, Math.floor(wrap01(f[0]) * G)) * G + Math.min(G - 1, Math.floor(wrap01(f[1]) * G))].push(i); });
    return (q: Vec2, ok: (i: number, r: Vec2) => boolean = () => true): number => {
      const f = frac(q), xa = wrap01(f[0]) * G, xb = wrap01(f[1]) * G;
      const ca = Math.min(G - 1, Math.floor(xa)), cb = Math.min(G - 1, Math.floor(xb));
      // Neighbouring cells only when q is within pos of the cell's side.
      const a0 = G > 1 && xa - ca < pad ? -1 : 0, a1 = G > 1 && ca + 1 - xa < pad ? 1 : 0;
      const b0 = G > 1 && xb - cb < pad ? -1 : 0, b1 = G > 1 && cb + 1 - xb < pad ? 1 : 0;
      for (let da = a0; da <= a1; da++) {
        for (let db = b0; db <= b1; db++) {
          for (const i of cells[((ca + da + G) % G) * G + ((cb + db + G) % G)]) {
            const r = residue(sub(q, pts[i]), A, B);
            if (norm(r) <= pos && ok(i, r)) return i;
          }
        }
      }
      return -1;
    };
  };
  const verts = T.realVertices;
  const vertexAt = pointGrid(verts);
  const midAt = pointGrid(T.edges.map(e => e.midpoint));
  const slots: Slot[] = []; // only closed loops are looked up by curve (open edges by midpoint)
  P.edges.forEach(pe => {
    if (pe.virtual !== false || !T.edges[torusOf[pe.id]].closed) return;
    const [lo, hi] = bbox(pe.curve);
    const cs = [frac([lo[0] - pos, lo[1] - pos]), frac([hi[0] + pos, lo[1] - pos]), frac([lo[0] - pos, hi[1] + pos]), frac([hi[0] + pos, hi[1] + pos])];
    slots.push({ pe: pe.id, curve: pe.curve, lo: [Math.min(...cs.map(c => c[0])), Math.min(...cs.map(c => c[1]))], hi: [Math.max(...cs.map(c => c[0])), Math.max(...cs.map(c => c[1]))] });
  });
  const GE = Math.max(1, Math.min(GRID_MAX, Math.ceil(Math.sqrt(slots.length))));
  const ecell = (x: number): number => Math.max(0, Math.min(GE - 1, Math.floor(x * GE)));
  const egrid: number[][] = Array.from({ length: GE * GE }, () => []);
  slots.forEach((sl, i) => {
    for (let ca = ecell(sl.lo[0]); ca <= ecell(sl.hi[0]); ca++) for (let cb = ecell(sl.lo[1]); cb <= ecell(sl.hi[1]); cb++) egrid[ca * GE + cb].push(i);
  });
  /** Real planar edges within pos of q (any period copy) that pass `keep`, with q's copy shift. */
  const edgesAt = (q: Vec2, keep: (pe: number) => boolean): { pe: number; t: number; shift: Vec2 }[] => {
    const f = frac(q);
    const a0 = wrap01(f[0]), b0 = wrap01(f[1]);
    const out: { pe: number; t: number; shift: Vec2 }[] = [];
    for (const da of [0, -1, 1]) {
      const a = a0 + da;
      if (a < -COPY_PAD || a > 1 + COPY_PAD) continue;
      for (const db of [0, -1, 1]) {
        const b = b0 + db;
        if (b < -COPY_PAD || b > 1 + COPY_PAD) continue;
        const qq = add(O, combo(a, b, A, B));
        for (const i of egrid[ecell(a) * GE + ecell(b)]) {
          const sl = slots[i];
          if (a < sl.lo[0] || a > sl.hi[0] || b < sl.lo[1] || b > sl.hi[1] || !keep(sl.pe)) continue;
          const cp = closestParam(sl.curve, qq);
          if (cp.dist <= pos) out.push({ pe: sl.pe, t: cp.t, shift: sub(qq, q) });
        }
      }
    }
    return out;
  };

  /**
   * The torus edge k that (L, t) maps edge e onto (−1 if none), and whether e's left face goes to
   * k's left face: the mapped direction runs along k's (sign s) and L keeps orientation (det > 0)
   * or both flip.
   */
  const matchEdge = (e: number, L: Lin, t: Vec2): { k: number; keepsSide: boolean } => {
    const E = T.edges[e], info = infos[e];
    const m = add(apply(L, info.mid), t), tan = apply(L, info.tan);
    const tanTol = Math.min(TAN_MAX, Math.max(TAN_MIN, (2 * pos) / E.lengthMm));
    const same = (F: TorusEdge): boolean => F.kind === E.kind && F.closed === E.closed && Math.abs(F.lengthMm - E.lengthMm) <= pos && (E.kind !== 'arc' || Math.abs(F.radius! - E.radius!) <= pos);
    const endsOk = (): boolean => !info.ends || info.ends.every(p => vertexAt(add(apply(L, p), t)) >= 0);
    const keepsSide = (along: Vec2): boolean => dot(tan, along) > 0 === detL(L) > 0;
    if (!E.closed) {
      // An open geometric edge maps midpoint to midpoint: look the image up among the midpoints.
      let side = false;
      const k = midAt(m, (i, r) => {
        const F = T.edges[i];
        if (F.closed || !same(F) || Math.abs(cross(tan, F.midTangent)) > tanTol) return false;
        // F's copy at the image: its midpoint sits at m − r, i.e. F's own data shifted by m − r − F.midpoint.
        if (E.kind === 'arc' && norm(sub(add(apply(L, info.centre!), t), add(infos[i].centre!, sub(sub(m, r), F.midpoint)))) > pos) return false;
        if (!endsOk()) return false;
        side = keepsSide(F.midTangent);
        return true;
      });
      return { k, keepsSide: side };
    }
    // A closed loop has no distinguished midpoint: the image must lie on a loop.
    for (const hit of edgesAt(m, pe => same(T.edges[torusOf[pe]]))) {
      const c = P.edges[hit.pe].curve;
      if (Math.abs(cross(tan, tangentAt(c, hit.t))) > tanTol) continue;
      if (c.kind === 'arc' && norm(sub(add(apply(L, info.centre!), t), sub(c.c, hit.shift))) > pos) continue;
      return { k: torusOf[hit.pe], keepsSide: keepsSide(tangentAt(c, hit.t, reversedOf[hit.pe])) };
    }
    return { k: -1, keepsSide: false };
  };
  /** Accepted symmetries' edge maps, for the classes. */
  const maps: { k: number; keepsSide: boolean }[][] = [];
  const order = T.edges.map(e => e.id); // the edge that last rejected a candidate is tried first
  const accept = (L: Lin, t: Vec2): boolean => {
    const m: { k: number; keepsSide: boolean }[] = [];
    for (let i = 0; i < order.length; i++) {
      const e = order[i], r = matchEdge(e, L, t);
      if (r.k < 0) {
        if (i > 0) { order.splice(i, 1); order.unshift(e); }
        return false;
      }
      m[e] = r;
    }
    maps.push(m);
    return true;
  };
  // Self-check: if the identity fails, the lookups are broken for this input; keep only the period.
  const ok = accept(IDENTITY, [0, 0]);
  if (!ok) notices.push('symmetry: the identity does not map the arrangement onto itself; symmetry search skipped');

  // Anchors: real vertices, else closed arc centres, else foot points of closed straight loops.
  const sameSig = (x: Sig, y: Sig): boolean => x.deg === y.deg && x.items.length === y.items.length && x.items.every((it, i) => it[0] === y.items[i][0] && Math.abs(it[1] - y.items[i][1]) <= pos);
  let anchors: Anchor[];
  let lines = false;
  if (verts.length > 0) {
    const items: [number, number][][] = verts.map(() => []);
    T.edges.forEach((e, k) => {
      const ends = infos[k].ends;
      if (!ends) return;
      for (const p of ends) { const v = vertexAt(p); if (v >= 0) items[v].push([e.kind === 'arc' ? 1 : 0, e.radius ?? 0]); }
    });
    anchors = verts.map((p, i) => ({ p, sig: { deg: items[i].length, items: items[i].sort((x, y) => x[0] - y[0] || x[1] - y[1]) } }));
  } else if (T.edges.some(e => e.closed && e.kind === 'arc')) {
    anchors = T.edges.filter(e => e.closed && e.kind === 'arc').map(e => ({ p: infos[e.id].centre!, sig: { deg: 0, items: [[1, e.radius!]] } }));
  } else {
    lines = true;
    anchors = T.edges.map(e => {
      const { mid, tan } = infos[e.id];
      const s = dot(sub(O, mid), tan);
      return { p: [mid[0] + s * tan[0], mid[1] + s * tan[1]] as Vec2, sig: { deg: 0, items: [[0, e.lengthMm]] } };
    });
  }
  const groups: Anchor[][] = [];
  for (const a of anchors) {
    const gr = groups.find(x => sameSig(x[0].sig, a.sig));
    if (gr) gr.push(a); else groups.push([a]);
  }
  const group = groups.reduce((x, y) => (y.length < x.length ? y : x));
  const v0 = group[0].p;

  // Translations, then the translation lattice Λ. A candidate already in the lattice of the
  // accepted ones is a symmetry without testing.
  const latticeOf = (trans: Vec2[]): [Vec2, Vec2] | null => {
    const fs = trans.map(t => coords(t, A, B));
    const fits = (D: number): boolean => fs.every(f => norm(combo(D * f[0] - Math.round(D * f[0]), D * f[1] - Math.round(D * f[1]), A, B)) / D <= pos);
    let D = 1;
    while (D <= MAX_DENOM && !fits(D)) D++;
    if (D > MAX_DENOM) return null;
    const gens: IVec[] = [[D, 0], [0, D], ...fs.map((f): IVec => [Math.round(D * f[0]), Math.round(D * f[1])])];
    const unit = { A: combo(1 / D, 0, A, B), B: combo(0, 1 / D, A, B) };
    const [p, q] = reduceLattice(gens, unit);
    return [nzv(combo(p[0], p[1], unit.A, unit.B)), nzv(combo(q[0], q[1], unit.A, unit.B))];
  };
  let basis = reducedPeriod();
  if (!lines) {
    const trans: Vec2[] = [];
    for (const a of ok ? group.slice(1) : []) {
      const t = sub(a.p, v0);
      if (norm(residue(t, basis[0], basis[1])) <= pos || !accept(IDENTITY, t)) continue;
      const next = latticeOf([...trans, t]);
      if (!next) { notices.push('symmetry: accepted translations do not form a lattice; dropped one'); continue; }
      trans.push(t);
      basis = next;
    }
  } else {
    // Parallel lines only: every translation along them is a symmetry, and the accepted ones
    // (foot point to foot point) run across them. Λ := the square lattice of side h aligned with
    // the lines, h = the spacing of the period and the accepted translations across the lines.
    const d = T.edges[0].midTangent, n: Vec2 = [-d[1], d[0]];
    let h = tgcd(dot(n, A), dot(n, B), pos);
    for (const a of ok ? group.slice(1) : []) {
      const t = sub(a.p, v0), x = dot(n, t);
      if (h > pos && Math.abs(x / h - Math.round(x / h)) * h <= pos) continue;
      if (accept(IDENTITY, t)) h = tgcd(h, x, pos);
    }
    if (h > pos) basis = [canonical([h * d[0], h * d[1]], pos), canonical([h * n[0], h * n[1]], pos)];
    else notices.push('symmetry: line spacing not commensurate with the period; using the period');
  }

  // Linear parts: the point group of Λ, one coset representative each.
  const symmetries: Sym[] = [{ L: IDENTITY, t: [0, 0] }];
  if (ok) {
    for (const L of pointGroup(basis[0], basis[1], pos)) {
      if (isIdentity(L)) continue;
      const Lv0 = apply(L, v0);
      for (const a of group) {
        const t = sub(a.p, Lv0);
        if (accept(L, t)) { symmetries.push({ L, t }); break; }
      }
    }
  }
  const [u, w] = basis;
  for (const s of symmetries) {
    const [a, b] = coords(s.t, u, w);
    let fa = a - Math.floor(a), fb = b - Math.floor(b);
    if (fa * norm(u) > norm(u) - pos) fa = 0;
    if (fb * norm(w) > norm(w) - pos) fb = 0;
    s.t = nzv(combo(fa, fb, u, w));
  }

  // Classes: orbits under the accepted maps; faces follow their edges' sides.
  const fuf = new UnionFind(T.faces.length), euf = new UnionFind(T.edges.length);
  for (const m of maps) {
    T.edges.forEach((e, i) => {
      const { k, keepsSide } = m[i], E = T.edges[k];
      euf.union(i, k);
      fuf.union(e.left, keepsSide ? E.left : E.right);
      fuf.union(e.right, keepsSide ? E.right : E.left);
    });
  }
  return {
    symmetries, basis, faceClass: fuf.labels(T.faces.length), edgeClass: euf.labels(T.edges.length),
    faceFold: T.faces.map(f => foldOf(f, basis)), poured: false,
  };
}

/** 'mirror' if some det −1 symmetry is a pure reflection modulo Λ, else 'glide' if any, else 'none'. */
function reflectionOf(symmetries: Sym[], basis: [Vec2, Vec2], pos: number): 'none' | 'glide' | 'mirror' {
  let out: 'none' | 'glide' | 'mirror' = 'none';
  for (const { L, t } of symmetries) {
    if (detL(L) > 0) continue;
    out = 'glide';
    // (L, t + λ) fixes its axis pointwise iff ax·(t + λ) = 0: ax·t must lie in the 1-D lattice ax·Λ.
    const c1: Vec2 = [1 + L[0], L[2]], c2: Vec2 = [L[1], 1 + L[3]];
    const c = norm(c1) >= norm(c2) ? c1 : c2, ax: Vec2 = [c[0] / norm(c), c[1] / norm(c)];
    const s = tgcd(dot(ax, basis[0]), dot(ax, basis[1]), pos);
    if (s > 0) {
      const x = dot(ax, t) / s;
      if (Math.abs(x - Math.round(x)) * s <= pos) return 'mirror';
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

/** `resolved`: the strokes instantiate built P from (re-resolved from g when omitted and g has roles). */
export function classify(g: Geometry, domain: Domain, P: Planar, T: Torus, resolved?: Resolved[]): Classified {
  const notices: string[] = [];
  const edgeRoles = resolveRoles(g, domain, P, T, resolved, notices);
  const pieces = physicalPieces(domain, P, T, edgeRoles);
  const r = analyse(domain, P, T, notices);
  return {
    edgeRoles,
    physicalPieces: pieces,
    faceClass: r.faceClass,
    edgeClass: r.edgeClass,
    symmetries: r.symmetries.map(s => ({ linear: [nz(s.L[0]), nz(s.L[1]), nz(s.L[2]), nz(s.L[3])], t: nzv(s.t) })),
    translationBasis: r.basis,
    rotationOrder: r.symmetries.filter(s => detL(s.L) > 0).length,
    reflection: reflectionOf(r.symmetries, r.basis, POS_TOL * domain.tolMm),
    poured: r.poured,
    faceFold: r.faceFold,
    notices,
  };
}
