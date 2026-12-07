// Planar arrangement of the clipped pieces inside the fundamental parallelogram F.
//
// Pieces (Task 4) plus F's four sides become a half-edge structure with exact face areas.
// Task 6 glues F's opposite sides into a torus, so two things here are a contract with it:
// - Virtual sides. D = O→O+A, U = O+B→O+A+B, L = O→O+B, R = O+A→O+A+B are real PEdges with
//   `virtual` set, `stroke` '' and `side` = their [t0, t1] interval along the side (from O along A
//   for D/U, along B for L/R). L and R are split at the identical sorted parameter list (the union
//   of both sides' hits), and so are D and U; interval ends are bit-identical across the pair, the
//   first starts at exactly 0 and the last ends at exactly 1.
// - The one cycle running around F's outside is discarded: its half-edges have faceOfHalf = −1.
//   Every other half-edge belongs to a face.
//
// Conventions
// - Edge e owns half-edges 2e (along the curve, reversed = false) and 2e + 1 (against it); the
//   twin of h is h ^ 1. A face lies on the left of its half-edges: outer cycles run CCW (positive
//   area), hole cycles CW (negative or zero area, a dangling tree having exactly zero).
// - Splitting and welding. Every point where a curve must be cut is an event record (curve,
//   parameter, point): curve ends, hits from `intersect`, overlap interval ends from `overlap`,
//   the matched side splits, and one artificial `loop` vertex at the leftmost point of a closed
//   loop with no other event. Records are welded by union-find: points within tolMm, and records on
//   one curve whose parameters are within tolMm of arc length. Runs of consecutive records with one
//   weld component collapse to one cut, so no edge shorter than tolMm survives (RF2). Segment ends
//   are snapped to their vertex's representative point; arcs keep their angles.
// - Accepted spec deviation: the weld is distance-only. Spec §6.1 asks for "symbolic identity
//   first, distance second"; the plan dropped the symbolic step (pieces reach this stage as plain
//   curves, without the snap identities they came from). The evidence that distance alone suffices
//   at tolMm = 1e-6·cell: the robustness fuzz (tests/kernel/fuzz.test.ts, 5000 recipes whose
//   segment ends are often x-snaps of earlier strokes) builds every recipe with exact area sums,
//   the torus Euler relation and interior points that locate back to their faces, and the
//   tangency, overlap and near-coincident-cut tests (RF1, RF2) pass without a symbolic merge.
//   Revisit if a recipe ever welds two distinct snaps closer than tolMm or splits one snap.
// - Overlaps (RF1). Overlapping pieces are cut at each other's overlap ends; the coincident
//   sub-edges that result (same two vertices, same geometry) merge into one edge owned by the lowest
//   strokeIndex. Other contributing strokes are listed in `mergedFrom` (deduped, never the owner).
// - Areas are exact: a cycle's area is Σ greenArea over its half-edges, summed per edge with the
//   net traversal count, so an edge walked both ways (a dangling stroke) contributes exactly zero.
// - Holes are assigned with an exact winding-number test on the true curves. Rings (`ring`,
//   `holes`) are open polygons (first point not repeated) flattened at domain.flatMm, used only by
//   `pointInFace` and for rendering.

import { bbox, closestParam, flatten, greenArea, intersect, length, overlap, pointAt, signedCurvature, split, tangentAt, type Curve } from './curves';
import { GeometryError } from './errors';
import type { Domain, Piece } from './instantiate';
import type { Vec2 } from './types';

export interface PVertex { p: Vec2; loop: boolean } // loop = artificial vertex on a closedLoop piece
export interface PEdge { id: number; curve: Curve; stroke: string; mergedFrom: string[]; virtual: false | 'L' | 'R' | 'D' | 'U'; side?: [number, number] }
export interface HalfEdge { edge: number; reversed: boolean; origin: number; next: number; cycle: number }
export interface PFace { id: number; outerCycle: number; holeCycles: number[]; ring: Vec2[]; holes: Vec2[][]; areaMm2: number }
export interface Planar { vertices: PVertex[]; edges: PEdge[]; half: HalfEdge[]; faces: PFace[]; faceOfHalf: number[] }

type Side = 'D' | 'U' | 'L' | 'R';

const TAU = 2 * Math.PI;
const FULL_REL = 1e-12; // same full-circle test as curves.ts
const BOX_PAD = 2; // × tolMm: slack on bounding boxes so touching curves are not missed
const CLUSTER_CROSS = 1e-7; // |cross| of unit tangents below which outgoing half-edges are tangent
const SAME_ARC = 2; // × tolMm: an arc's midpoint this close to another arc on the same vertices = same arc

// Weld record priorities: the representative of a weld component is its lowest-priority record.
const P_CORNER = 0, P_SIDE = 1, P_END = 2, P_HIT = 3, P_LOOP = 4;

interface Src { curve: Curve; stroke: string; strokeIndex: number; virtual: false | Side; full: boolean }
interface Rec { src: number; t: number; pt: Vec2; prio: number; loop: boolean }
interface Cand { curve: Curve; u: number; v: number; stroke: string; strokeIndex: number; virtual: false | Side; side?: [number, number]; contrib: { stroke: string; strokeIndex: number }[] }

// ---------------------------------------------------------------------------------------------
// Small helpers

const add = (p: Vec2, q: Vec2): Vec2 => [p[0] + q[0], p[1] + q[1]];
const cross = (p: Vec2, q: Vec2): number => p[0] * q[1] - p[1] * q[0];
const dot = (p: Vec2, q: Vec2): number => p[0] * q[0] + p[1] * q[1];
const dist = (p: Vec2, q: Vec2): number => Math.hypot(p[0] - q[0], p[1] - q[1]);
const startOf = (c: Curve): number => (c.kind === 'seg' ? 0 : c.t0);
const endOf = (c: Curve): number => (c.kind === 'seg' ? 1 : c.t1);
const isFull = (c: Curve): boolean => c.kind === 'arc' && c.t1 - c.t0 >= TAU * (1 - FULL_REL);
/** Millimetres per unit of c's parameter. */
const scaleOf = (c: Curve): number => (c.kind === 'seg' ? length(c) : c.r);
const nz = (x: number): number => x + 0; // −0 → 0 (JSON loses the sign of zero)

function boxesMeet(p: [Vec2, Vec2], q: [Vec2, Vec2], d: number): boolean {
  return p[0][0] - d <= q[1][0] && q[0][0] - d <= p[1][0] && p[0][1] - d <= q[1][1] && q[0][1] - d <= p[1][1];
}

class UnionFind {
  private parent: number[] = [];
  make(): number { this.parent.push(this.parent.length); return this.parent.length - 1; }
  find(x: number): number {
    while (this.parent[x] !== x) { this.parent[x] = this.parent[this.parent[x]]; x = this.parent[x]; }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/** Half-open even–odd test against an open polygon ring. */
function inRing(ring: Vec2[], p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    if ((a[1] > p[1]) !== (b[1] > p[1])) {
      const x = a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (p[0] < x) inside = !inside;
    }
  }
  return inside;
}

/**
 * Change of arg(x − p) as x traverses c (reversed flips it), exact for the true curve: a segment
 * or an arc with p outside its circle subtends the principal angle between its end points (arg
 * stays within an interval narrower than π); with p strictly inside the circle arg increases
 * monotonically along the CCW arc, so it subtends the CCW angle from start to end (2π for a full
 * circle). p must not lie on c. Exported for Task 6's exact point location.
 */
export function subtended(c: Curve, reversed: boolean, p: Vec2): number {
  const a = pointAt(c, startOf(c)), b = pointAt(c, endOf(c));
  const u: Vec2 = [a[0] - p[0], a[1] - p[1]], w: Vec2 = [b[0] - p[0], b[1] - p[1]];
  let d = Math.atan2(cross(u, w), dot(u, w));
  if (c.kind === 'arc' && dist(p, c.c) < c.r) {
    if (isFull(c)) d = TAU;
    else if (d <= 0) d += TAU;
  }
  return reversed ? -d : d;
}

// ---------------------------------------------------------------------------------------------
// Events

/** A parameter of a full circle wrapped into [t0, t0 + 2π). */
function wrapFull(c: Curve, t: number): number {
  if (c.kind !== 'arc') return t;
  let x = (t - c.t0) % TAU;
  if (x < 0) x += TAU;
  return x >= TAU ? c.t0 : c.t0 + x;
}

function collectEvents(srcs: Src[], nSides: number, tolMm: number): Rec[] {
  const recs: Rec[] = [];
  const push = (src: number, t: number, pt: Vec2, prio: number, loop = false): void => {
    const s = srcs[src];
    const c = s.curve;
    const tt = s.full ? wrapFull(c, t) : Math.min(endOf(c), Math.max(startOf(c), t));
    recs.push({ src, t: tt, pt, prio, loop });
  };

  // Side corners and open-curve ends.
  srcs.forEach((s, i) => {
    if (s.full) return;
    const c = s.curve;
    const prio = s.virtual ? P_CORNER : P_END;
    push(i, startOf(c), pointAt(c, startOf(c)), prio);
    push(i, endOf(c), pointAt(c, endOf(c)), prio);
  });

  const boxes = srcs.map(s => bbox(s.curve));
  const pad = BOX_PAD * tolMm;
  const sideTs: Record<Side, number[]> = { D: [], U: [], L: [], R: [] };

  for (let i = nSides; i < srcs.length; i++) {
    const p = srcs[i].curve;
    // Piece × side: hits on the piece now, side parameters for the matched split below.
    for (let s = 0; s < nSides; s++) {
      if (!boxesMeet(boxes[i], boxes[s], pad)) continue;
      for (const h of intersect(p, srcs[s].curve, tolMm)) {
        push(i, h.tp, h.pt, P_HIT);
        sideTs[srcs[s].virtual as Side].push(h.tq);
      }
    }
    // Piece × piece: hits and overlap interval ends on both.
    for (let j = i + 1; j < srcs.length; j++) {
      if (!boxesMeet(boxes[i], boxes[j], pad)) continue;
      const q = srcs[j].curve;
      for (const h of intersect(p, q, tolMm)) { push(i, h.tp, h.pt, P_HIT); push(j, h.tq, h.pt, P_HIT); }
      // Two coincident full circles share no real vertex: they merge as loops (same leftmost point).
      if (srcs[i].full && srcs[j].full) continue;
      for (const ov of overlap(p, q, tolMm)) {
        for (const t of ov.p) push(i, t, pointAt(p, t), P_HIT);
        for (const t of ov.q) push(j, t, pointAt(q, t), P_HIT);
      }
    }
  }

  // Matched side splits: L and R (and D and U) are cut at one identical sorted list.
  const sideIdx = (k: Side) => srcs.findIndex(s => s.virtual === k);
  for (const [a, b] of [['L', 'R'], ['D', 'U']] as const) {
    const ia = sideIdx(a), ib = sideIdx(b);
    const pt = tolMm / length(srcs[ia].curve);
    const list: number[] = [];
    for (const t of [...sideTs[a], ...sideTs[b]].sort((x, y) => x - y)) {
      if (t <= pt || t >= 1 - pt) continue; // a corner (excluded by domain validation)
      if (list.length === 0 || t - list[list.length - 1] > pt) list.push(t);
    }
    for (const t of list) {
      push(ia, t, pointAt(srcs[ia].curve, t), P_SIDE);
      push(ib, t, pointAt(srcs[ib].curve, t), P_SIDE);
    }
  }

  // A closed loop with no event gets one artificial vertex at its leftmost point.
  srcs.forEach((s, i) => {
    if (!s.full || recs.some(r => r.src === i)) return;
    const t = wrapFull(s.curve, Math.PI);
    push(i, t, pointAt(s.curve, t), P_LOOP, true);
  });
  return recs;
}

/** Welds records: points within tolMm, and neighbours on one curve within tolMm of arc length. */
function weld(recs: Rec[], srcs: Src[], tolMm: number): { comp: number[]; reps: Vec2[]; loop: boolean[] } {
  const uf = new UnionFind();
  recs.forEach(() => uf.make());
  const grid = new Map<string, number[]>();
  const cell = (x: number) => Math.floor(x / tolMm);
  recs.forEach((r, i) => {
    const cx = cell(r.pt[0]), cy = cell(r.pt[1]);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (dist(recs[j].pt, r.pt) <= tolMm) uf.union(i, j);
      }
    }
    const key = `${cx},${cy}`;
    const list = grid.get(key);
    if (list) list.push(i); else grid.set(key, [i]);
  });
  const bySrc = new Map<number, number[]>();
  recs.forEach((r, i) => { const l = bySrc.get(r.src); if (l) l.push(i); else bySrc.set(r.src, [i]); });
  for (const [s, ids] of bySrc) {
    const c = srcs[s].curve;
    const k = scaleOf(c);
    ids.sort((x, y) => recs[x].t - recs[y].t || x - y);
    for (let n = 1; n < ids.length; n++) if ((recs[ids[n]].t - recs[ids[n - 1]].t) * k <= tolMm) uf.union(ids[n], ids[n - 1]);
    if (srcs[s].full && ids.length > 1 && (recs[ids[0]].t + TAU - recs[ids[ids.length - 1]].t) * k <= tolMm) uf.union(ids[0], ids[ids.length - 1]);
  }
  // Components numbered by first record; representative = lowest priority, then earliest.
  const compOfRoot = new Map<number, number>();
  const comp: number[] = [];
  const best: number[] = [];
  const loop: boolean[] = [];
  recs.forEach((r, i) => {
    const root = uf.find(i);
    let c = compOfRoot.get(root);
    if (c === undefined) { c = best.length; compOfRoot.set(root, c); best.push(i); loop.push(true); }
    comp.push(c);
    if (r.prio < recs[best[c]].prio) best[c] = i;
    if (!r.loop) loop[c] = false;
  });
  return { comp, reps: best.map(i => [nz(recs[i].pt[0]), nz(recs[i].pt[1])]), loop };
}

// ---------------------------------------------------------------------------------------------
// Splitting into candidate edges

function cutCurves(srcs: Src[], recs: Rec[], comp: number[], reps: Vec2[]): Cand[] {
  const bySrc: number[][] = srcs.map(() => []);
  recs.forEach((r, i) => bySrc[r.src].push(i));
  const out: Cand[] = [];
  srcs.forEach((s, si) => {
    const c = s.curve;
    const ids = bySrc[si].sort((x, y) => recs[x].t - recs[y].t || x - y);
    // Collapse runs of one component, keeping an exact end parameter where the run has one.
    const cuts: { t: number; v: number }[] = [];
    const isEnd = (t: number) => !s.full && (t === startOf(c) || t === endOf(c));
    for (const i of ids) {
      const last = cuts[cuts.length - 1];
      if (last && last.v === comp[i]) { if (isEnd(recs[i].t) && !isEnd(last.t)) last.t = recs[i].t; continue; }
      cuts.push({ t: recs[i].t, v: comp[i] });
    }
    if (s.full && cuts.length > 1 && cuts[0].v === cuts[cuts.length - 1].v) cuts.pop();
    const base = { stroke: s.stroke, strokeIndex: s.strokeIndex, virtual: s.virtual };
    const contrib = s.virtual ? [] : [{ stroke: s.stroke, strokeIndex: s.strokeIndex }];
    if (s.full) {
      if (cuts.length === 0) return;
      const arcs = split(c, cuts.map(k => k.t));
      if (arcs.length !== cuts.length) throw new GeometryError('internal', `planar: closed loop of ${s.stroke} split into ${arcs.length} pieces at ${cuts.length} cuts`);
      arcs.forEach((a, k) => out.push({ ...base, curve: a, u: cuts[k].v, v: cuts[(k + 1) % cuts.length].v, contrib: [...contrib] }));
      return;
    }
    for (let k = 0; k + 1 < cuts.length; k++) {
      const a = cuts[k], b = cuts[k + 1];
      const curve: Curve = c.kind === 'seg'
        ? { kind: 'seg', a: [reps[a.v][0], reps[a.v][1]], b: [reps[b.v][0], reps[b.v][1]] }
        : { kind: 'arc', c: [c.c[0], c.c[1]], r: c.r, t0: a.t, t1: b.t };
      const cand: Cand = { ...base, curve, u: a.v, v: b.v, contrib: [...contrib] };
      if (s.virtual) cand.side = [a.t, b.t];
      out.push(cand);
    }
  });
  return out;
}

/** Two candidates on the same vertex pair that are the same curve (RF1). */
function sameEdge(x: Cand, y: Cand, tolMm: number): boolean {
  if (x.virtual || y.virtual || x.curve.kind !== y.curve.kind) return false;
  if (x.curve.kind === 'seg') return true; // one straight segment between two vertices
  const yc = y.curve;
  const mid = pointAt(yc, (startOf(yc) + endOf(yc)) / 2);
  return closestParam(x.curve, mid).dist <= SAME_ARC * tolMm;
}

/** Merges coincident candidates; the lowest strokeIndex owns the edge. */
function mergeCoincident(cands: Cand[], tolMm: number): Cand[] {
  const kept: Cand[] = [];
  const groups = new Map<string, number[]>();
  for (const c of cands) {
    const key = c.u < c.v ? `${c.u},${c.v}` : `${c.v},${c.u}`;
    const g = groups.get(key) ?? [];
    const hit = g.find(k => sameEdge(kept[k], c, tolMm));
    if (hit === undefined) { g.push(kept.length); groups.set(key, g); kept.push(c); continue; }
    const k = kept[hit];
    if (c.strokeIndex < k.strokeIndex) kept[hit] = { ...c, contrib: [...k.contrib, ...c.contrib] };
    else k.contrib.push(...c.contrib);
  }
  return kept;
}

// ---------------------------------------------------------------------------------------------
// Rotation order

interface Out { h: number; tan: Vec2; ang: number; k: number }

/** Outgoing half-edges at one vertex in CCW order (tangent angle, then curvature within tangent clusters). */
function orderAround(items: Out[]): number[] {
  const n = items.length;
  items.sort((x, y) => x.ang - y.ang || x.h - y.h);
  if (n <= 1) return items.map(i => i.h);
  const same = (x: Out, y: Out) => dot(x.tan, y.tan) > 0 && Math.abs(cross(x.tan, y.tan)) < CLUSTER_CROSS;
  let start = 0;
  for (let i = 0; i < n; i++) if (!same(items[(i + n - 1) % n], items[i])) { start = i; break; }
  const rot = [...items.slice(start), ...items.slice(0, start)];
  const out: number[] = [];
  const flush = (cl: Out[]) => {
    cl.sort((x, y) => x.k - y.k || -Math.sign(cross(x.tan, y.tan)) || x.h - y.h);
    for (const c of cl) out.push(c.h);
  };
  let cl = [rot[0]];
  for (let i = 1; i < n; i++) {
    if (same(rot[i - 1], rot[i])) cl.push(rot[i]);
    else { flush(cl); cl = [rot[i]]; }
  }
  flush(cl);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Build

export function buildPlanar(domain: Domain, pieces: Piece[]): Planar {
  const { O, A, B, tolMm, flatMm } = domain;
  const OA = add(O, A), OB = add(O, B), OAB = add(OA, B);
  const side = (k: Side, a: Vec2, b: Vec2): Src => ({ curve: { kind: 'seg', a, b }, stroke: '', strokeIndex: -1, virtual: k, full: false });
  const srcs: Src[] = [side('D', O, OA), side('U', OB, OAB), side('L', O, OB), side('R', OA, OAB)];
  const nSides = srcs.length;
  for (const p of pieces) srcs.push({ curve: p.curve, stroke: p.stroke, strokeIndex: p.strokeIndex, virtual: false, full: isFull(p.curve) });

  // 1–4. Events (with matched side splits), weld, split, merge overlaps.
  const recs = collectEvents(srcs, nSides, tolMm);
  const { comp, reps, loop } = weld(recs, srcs, tolMm);
  const cands = mergeCoincident(cutCurves(srcs, recs, comp, reps), tolMm);

  // Vertices in order of first use; edges and half-edges.
  const vid = new Map<number, number>();
  const vertices: PVertex[] = [];
  const vOf = (c: number): number => {
    let v = vid.get(c);
    if (v === undefined) { v = vertices.length; vid.set(c, v); vertices.push({ p: [reps[c][0], reps[c][1]], loop: loop[c] }); }
    return v;
  };
  const edges: PEdge[] = [];
  const half: HalfEdge[] = [];
  cands.forEach((c, id) => {
    const u = vOf(c.u), v = vOf(c.v);
    const seen = new Set<string>([c.stroke]);
    const mergedFrom: string[] = [];
    for (const k of [...c.contrib].sort((x, y) => x.strokeIndex - y.strokeIndex)) if (!seen.has(k.stroke)) { seen.add(k.stroke); mergedFrom.push(k.stroke); }
    const cv = c.curve;
    const curve: Curve = cv.kind === 'seg' ? cv : { kind: 'arc', c: [nz(cv.c[0]), nz(cv.c[1])], r: cv.r, t0: nz(cv.t0), t1: nz(cv.t1) };
    const e: PEdge = { id, curve, stroke: c.stroke, mergedFrom, virtual: c.virtual };
    if (c.side) e.side = [nz(c.side[0]), nz(c.side[1])];
    edges.push(e);
    half.push({ edge: id, reversed: false, origin: u, next: -1, cycle: -1 }, { edge: id, reversed: true, origin: v, next: -1, cycle: -1 });
  });

  // Task 6 pairs L/R and D/U virtual edges index by index: their intervals must be identical.
  const sideList = (k: Side) => edges.filter(e => e.virtual === k).map(e => e.side!).sort((x, y) => x[0] - y[0]);
  for (const [a, b] of [['L', 'R'], ['D', 'U']] as const) {
    const x = sideList(a), y = sideList(b);
    const ok = x.length === y.length && x.length > 0 && x[0][0] === 0 && x[x.length - 1][1] === 1
      && x.every((iv, i) => iv[0] === y[i][0] && iv[1] === y[i][1] && (i === 0 || iv[0] === x[i - 1][1]));
    if (!ok) throw new GeometryError('internal', `planar: virtual sides ${a} and ${b} are split differently (${JSON.stringify(x)} vs ${JSON.stringify(y)})`);
  }

  // 5. Rotation order; next(h) is the outgoing half-edge just clockwise of twin(h) at h's end.
  const around: Out[][] = vertices.map(() => []);
  half.forEach((h, i) => {
    const c = edges[h.edge].curve;
    const tan = h.reversed ? tangentAt(c, endOf(c), true) : tangentAt(c, startOf(c), false);
    let ang = Math.atan2(tan[1], tan[0]);
    if (ang < 0) ang += TAU;
    if (ang >= TAU) ang = 0;
    around[h.origin].push({ h: i, tan, ang, k: signedCurvature(c, h.reversed) });
  });
  const pos = new Array<number>(half.length);
  const order = around.map(items => { const o = orderAround(items); o.forEach((h, k) => { pos[h] = k; }); return o; });
  half.forEach((h, i) => {
    const twin = i ^ 1;
    const ring = order[half[twin].origin];
    h.next = ring[(pos[twin] - 1 + ring.length) % ring.length];
  });

  // 6. Cycles and exact areas.
  const cycles: number[][] = [];
  half.forEach((_, i) => {
    if (half[i].cycle >= 0) return;
    const cyc: number[] = [];
    for (let h = i; half[h].cycle < 0; h = half[h].next) { half[h].cycle = cycles.length; cyc.push(h); }
    cycles.push(cyc);
  });
  const cycleArea = cycles.map(cyc => {
    const coef = new Map<number, number>();
    for (const h of cyc) coef.set(half[h].edge, (coef.get(half[h].edge) ?? 0) + (half[h].reversed ? -1 : 1));
    let a = 0;
    for (const [e, k] of coef) if (k !== 0) a += k * greenArea(edges[e].curve, false);
    return a;
  });
  const ringOf = (cyc: number[]): Vec2[] => {
    const pts: Vec2[] = [];
    for (const h of cyc) {
      const f = flatten(edges[half[h].edge].curve, flatMm);
      if (half[h].reversed) f.reverse();
      for (let k = 0; k + 1 < f.length; k++) pts.push([nz(f[k][0]), nz(f[k][1])]);
    }
    return pts;
  };

  // The cycle around F's outside runs along the first D edge with F on its right.
  const det = cross(A, B);
  const firstD = edges.findIndex(e => e.virtual === 'D');
  const outside = half[2 * firstD + (det > 0 ? 1 : 0)].cycle;
  if (!(cycleArea[outside] < 0)) throw new GeometryError('internal', 'planar: the cycle around F is not clockwise');

  const faces: PFace[] = [];
  const faceOfCycle = cycles.map(() => -1);
  cycles.forEach((cyc, ci) => {
    if (ci === outside || !(cycleArea[ci] > 0)) return;
    faceOfCycle[ci] = faces.length;
    faces.push({ id: faces.length, outerCycle: ci, holeCycles: [], ring: ringOf(cyc), holes: [], areaMm2: cycleArea[ci] });
  });

  // 7. Each hole goes to the smallest outer cycle, of another component, that contains it. The
  // test is exact (winding number on the true curves), not on the flattened rings: an island may
  // sit closer than flatMm to its container's arcs, where flattened chords cut inside the arc.
  const winding = (cyc: number[], p: Vec2): number => {
    let sum = 0;
    for (const h of cyc) sum += subtended(edges[half[h].edge].curve, half[h].reversed, p);
    return Math.round(sum / TAU);
  };
  const uf = new UnionFind();
  vertices.forEach(() => uf.make());
  for (let e = 0; e < edges.length; e++) uf.union(half[2 * e].origin, half[2 * e + 1].origin);
  cycles.forEach((cyc, ci) => {
    if (ci === outside || cycleArea[ci] > 0) return;
    const v = half[cyc[0]].origin;
    const p = vertices[v].p;
    let best = -1;
    for (const f of faces) {
      if (uf.find(half[cycles[f.outerCycle][0]].origin) === uf.find(v)) continue;
      if (winding(cycles[f.outerCycle], p) === 0) continue;
      if (best < 0 || cycleArea[f.outerCycle] < cycleArea[faces[best].outerCycle]) best = f.id;
    }
    if (best < 0) throw new GeometryError('internal', `planar: hole cycle ${ci} at [${p[0]}, ${p[1]}] lies in no face`);
    const f = faces[best];
    f.holeCycles.push(ci);
    f.holes.push(ringOf(cyc));
    f.areaMm2 += cycleArea[ci];
    faceOfCycle[ci] = best;
  });

  const faceOfHalf = half.map(h => faceOfCycle[h.cycle]);
  return { vertices, edges, half, faces, faceOfHalf };
}

/** Whether p lies in planar face faceId (inside its outer ring, outside its holes; flattened rings). */
export function pointInFace(P: Planar, faceId: number, p: Vec2): boolean {
  const f = P.faces[faceId];
  if (!f || !inRing(f.ring, p)) return false;
  return !f.holes.some(h => inRing(h, p));
}
