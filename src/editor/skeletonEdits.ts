// Skeleton, repeat and snap-density edits. Pure ES2022, no DOM; src/ui/sidebar.ts draws the controls.
//
// Repeat changes keep the drawing where it is in mm (the user's rule: "make the tiling 2x2 instead
// of 2x1 so i can do things that vary on column").
// - Growing copies the old repeat unit into every new cell, shifted by whole old-unit offsets d
//   (lattice units). Every user stroke is copied per d (ids suffixed `+i.j`), keeping its `seq`:
//   an erasure must cut against every copy of the strokes before it, exactly as it cut against
//   their period translates before, so copies share their original's stamp (and an erasure's
//   copies join its batch). x-snap refs are re-aimed at the copy that now carries the translate
//   they met. A copy is made only where its anchor (first point, or a ref's `near`) lands in the
//   new unit, so a non-multiple growth (2 → 3) fills the extra cell from the first old cell.
// - Erasures and roles are rewritten, not copied: each one's computed span (erasureSpans / spanOf
//   on the recipe as it stood) gives a fresh `near` at the span's middle, never a span boundary,
//   on every stroke copy (or that cell's own skeleton line `sk.<f>.<i>.<j>`) through that point.
// - Shrinking keeps the cells with index below the new counts. A user stroke goes when every ref
//   point lies in a removed cell; a kept stroke that spans into removed cells stays and is
//   re-normalised, unless the smaller period makes it a translate of an earlier kept stroke (a
//   grown copy reaching back into cell 0): then it goes and its erasures and roles in the kept
//   cells move to that stroke. A stroke redrawn in the very same place always stays. Refs to a
//   removed skeleton line go to its translate in the kept cells, refs to a removed user stroke go
//   to an earlier kept stroke it is a period translate of; a stroke left with a ref to nothing
//   goes too (repeatedly). Other erasures and roles on removed strokes go.
// - Mixed: shrink first, then grow.

import { bbox, closestParam, translate, type Curve } from '../kernel/curves';
import { erasureSpans, resolveStrokes, spanOf, strokeLinePeriod, strokePoint, translatesNear, type Resolved } from '../kernel/instantiate';
import {
  fromLattice, GeometryError, latticeBasis, MAX_REPEAT, periodVectors, toLattice, validateGeometry,
  type EdgeRef, type EdgeRole, type Geometry, type Skeleton, type SnapDensity, type SnapRef, type Stroke, type Vec2,
} from '../kernel/index';
import { onBuild, onPresent } from './deferred';
import { curveMid } from './hit';
import type { Built } from './kernelClient';
import { latticeCircleSteps, MAX_CIRCLE_STEPS, MIN_CIRCLE_STEPS, sameRecipe, type Recipe } from './recipe';
import { normalizeStroke } from './snaps';

type Off = [number, number];
type Result = { recipe: Recipe } | { error: string };

const EPS = 1e-9;
const SAME_REL = 1e-7; // × min cell edge: two curves this close are the same curve
// Rotated-square aspects w:h (inverses too), as validateSkeleton accepts them.
const ASPECTS: [number, number][] = [[1, 1], [2, 1], [3, 2], [4, 3], [3, 1]];

const mod = (x: number, n: number): number => ((x % n) + n) % n;
const clean = (p: Vec2): Vec2 => [p[0] + 0, p[1] + 0];
const add = (p: Vec2, d: Off): Vec2 => [p[0] + d[0], p[1] + d[1]];
const same = (a: unknown, b: unknown): boolean =>
  sameRecipe({ version: 1, geometry: a, snapDensity: 2 } as unknown as Recipe, { version: 1, geometry: b, snapDensity: 2 } as unknown as Recipe);

// ---------------------------------------------------------------------------------------------
// Skeleton and snap density

/** True when w:h is one of the rotated-square aspects (or an inverse). */
function aspectOnList(w: number, h: number): boolean {
  return ASPECTS.some(([n, d]) => { const t = n / d; return Math.abs(w / h - t) <= 1e-9 * t || Math.abs(h / w - t) <= 1e-9 * t; });
}

/** The height for width w nearest h (by |log ratio|) among the rotated-square aspects; h itself when on the list. */
function nearestAspectH(w: number, h: number): number {
  if (aspectOnList(w, h)) return h;
  const r = Math.log(w / h);
  let best = h, bd = Infinity;
  for (const [n, d] of ASPECTS) {
    for (const [p, q] of [[n, d], [d, n]]) {
      const dd = Math.abs(r - Math.log(p / q));
      if (dd < bd - 1e-12) { bd = dd; best = (w * q) / p; }
    }
  }
  return best;
}

/**
 * A lattice change resets rotation (0), drop ([0,1]) and intervals (none), and makes the cell
 * [w, w] for triangle/hexagon; fields the patch names win over the reset. A square at 45° snaps
 * its aspect, keeping w. Strokes keep their lattice fractions. Invalid → { error: code }, r untouched.
 */
export function setSkeleton(r: Recipe, patch: Partial<Skeleton>): Result {
  const s0 = r.geometry.skeleton;
  let s: Skeleton = { ...s0, cellMm: [s0.cellMm[0], s0.cellMm[1]] };
  if (patch.lattice !== undefined && patch.lattice !== s0.lattice) {
    s = { lattice: patch.lattice, cellMm: [s0.cellMm[0], s0.cellMm[0]], rotationDeg: 0, drop: [0, 1] };
  }
  if (patch.rotationDeg !== undefined) s.rotationDeg = patch.rotationDeg;
  if (patch.drop !== undefined) s.drop = [patch.drop[0], patch.drop[1]];
  if ('intervals' in patch) {
    const iv = patch.intervals;
    if (iv === undefined || (iv.x === undefined && iv.y === undefined)) delete s.intervals;
    else s.intervals = { ...(iv.x ? { x: iv.x } : {}), ...(iv.y ? { y: iv.y } : {}) };
  }
  if (patch.cellMm !== undefined) s.cellMm = [patch.cellMm[0], patch.cellMm[1]];
  if (s.lattice !== 'square') s.cellMm = [s.cellMm[0], s.cellMm[0]];
  const [w, h] = s.cellMm;
  if (s.lattice === 'square' && s.rotationDeg === 45 && w > 0 && h > 0 && Number.isFinite(w / h)) s.cellMm = [w, nearestAspectH(w, h)];
  const geometry: Geometry = { ...r.geometry, skeleton: s };
  try {
    validateGeometry(geometry);
  } catch (e) {
    if (e instanceof GeometryError) return { error: e.code };
    throw e;
  }
  return same(s, s0) ? { recipe: r } : { recipe: { ...r, geometry } };
}

export function setSnapDensity(r: Recipe, d: SnapDensity): Recipe {
  return r.snapDensity === d ? r : { ...r, snapDensity: d };
}

/**
 * Polar snaps: n points round every full circle. The lattice's own count (8 on □, 12 on △/⬡), which
 * the kernel always offers, clears the setting; out of range or not whole leaves the recipe as is.
 */
export function setCircleSteps(r: Recipe, n: number): Recipe {
  if (!(Number.isInteger(n) && n >= MIN_CIRCLE_STEPS && n <= MAX_CIRCLE_STEPS)) return r;
  if (n === latticeCircleSteps(r.geometry.skeleton.lattice)) {
    if (r.circleSteps === undefined) return r;
    const { circleSteps: _drop, ...rest } = r;
    return rest;
  }
  return r.circleSteps === n ? r : { ...r, circleSteps: n };
}

// ---------------------------------------------------------------------------------------------
// Refs

const SK = /^sk\.([a-z0-9]+)\.(-?\d+)\.(-?\d+)$/;
const skel = (id: string): { fam: string; at: Off } | null => {
  const m = SK.exec(id);
  return m ? { fam: m[1], at: [Number(m[2]), Number(m[3])] } : null;
};

const refPoint = (ref: SnapRef): Vec2 => (ref.k === 'g' ? [ref.i + ref.u[0] / ref.u[1], ref.j + ref.v[0] / ref.v[1]] : ref.near);
const firstRef = (s: Stroke): SnapRef => (s.kind === 'arc' ? s.c : s.p);
const refsOf = (s: Stroke): SnapRef[] => (s.kind === 'arc' ? [s.c, s.r, ...(s.from ? [s.from] : []), ...(s.to ? [s.to] : [])] : 'dir' in s ? [s.p] : [s.p, s.q]);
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
const withSeq = <T extends object>(x: T, seq: number | undefined): T => (seq === undefined ? x : { ...x, seq });

/** The recipe with every user stroke shifted (by whole periods) so its first point is in the base unit. */
function normalized(r: Recipe): Recipe {
  return { ...r, geometry: { ...r.geometry, strokes: r.geometry.strokes.map(s => normalizeStroke(r, s)) } };
}

interface Old {
  g: Geometry; N: number; M: number;
  per: { A: Vec2; B: Vec2 };
  byId: Map<string, Resolved>; // strokes before erasures, as x-snaps see them
  minCell: number;
}

function oldOf(g: Geometry): Old {
  const [N, M] = g.repeat;
  const { a, b } = latticeBasis(g.skeleton);
  const { resolved } = resolveStrokes({ ...g, erasures: [] });
  return { g, N, M, per: periodVectors(g.skeleton, g.repeat), byId: new Map(resolved.map(x => [x.stroke, x])), minCell: Math.min(Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1])) };
}

/** Old-period translates (lattice offsets) of stroke `id` passing nearest pMm, nearest first. */
function translatesOf(o: Old, id: string, pMm: Vec2): { t: Off; d: number }[] {
  const R = o.byId.get(id);
  if (!R) return [];
  for (const reach of [0.5 * o.minCell, Math.hypot(o.per.A[0], o.per.A[1]) + Math.hypot(o.per.B[0], o.per.B[1])]) {
    const best = new Map<string, { t: Off; d: number }>();
    for (const c of R.curves) {
      for (const [m, n] of translatesNear(bbox(c), [[pMm[0] - reach, pMm[1] - reach], [pMm[0] + reach, pMm[1] + reach]], o.per)) {
        const v: Vec2 = [m * o.per.A[0] + n * o.per.B[0], m * o.per.A[1] + n * o.per.B[1]];
        const d = closestParam(translate(c, v), pMm).dist;
        const k = `${m},${n}`;
        if (!best.has(k) || best.get(k)!.d > d) best.set(k, { t: [m * o.N, n * o.M], d });
      }
    }
    if (best.size > 0) return [...best.values()].sort((x, y) => x.d - y.d);
  }
  return [];
}

/** The primitive lattice direction of a periodic line, or null for any other stroke. */
function lineDir(s: Stroke, repeat: [number, number]): Off | null {
  if (s.kind !== 'line') return null;
  const lp = strokeLinePeriod(s, repeat);
  return lp ? [lp.du, lp.dv] : null;
}

function gcd(x: number, y: number): number {
  x = Math.abs(x); y = Math.abs(y);
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** Copies at offsets c1, c2 of one stroke are the same curve on the period (n, m). */
function coincide(dir: Off | null, c1: Off, c2: Off, n: number, m: number): boolean {
  const w0 = c2[0] - c1[0], w1 = c2[1] - c1[1];
  if (!dir) return mod(w0, n) === 0 && mod(w1, m) === 0;
  // A periodic line: c2 − c1 = s·dir + (x·n, y·m) for some real s and integers x, y.
  const [du, dv] = dir;
  const c = du * w1 - dv * w0;
  const g = gcd(du * m, dv * n);
  return g === 0 ? c === 0 : c % g === 0;
}

/** The span each role covers, as classes.ts finds it (the recipe as it stood at the role's seq). */
function roleSpans(g: Geometry): (Curve | null)[] {
  const cache = new Map<string, Resolved[]>();
  return g.roles.map(x => {
    const s = x.at.seq ?? Infinity;
    const strokes = g.strokes.filter(t => (t.seq ?? 0) < s), erasures = g.erasures.filter(e => (e.seq ?? Infinity) <= s);
    const key = `${strokes.length},${erasures.length}`;
    if (!cache.has(key)) cache.set(key, resolveStrokes({ ...g, strokes, erasures }).resolved);
    return spanOf(g, cache.get(key)!, x.at);
  });
}

// ---------------------------------------------------------------------------------------------
// Growing

interface Copy { off: Off; id: string }

function freshId(id: string, d: Off, taken: Set<string>): string {
  const m = /^(.*)\+(-?\d+)\.(-?\d+)$/.exec(id);
  const root = m ? m[1] : id;
  const o: Off = m ? [Number(m[2]) + d[0], Number(m[3]) + d[1]] : d;
  let out = `${root}+${o[0]}.${o[1]}`;
  for (let k = 2; taken.has(out); k++) out = `${root}+${o[0]}.${o[1]}.${k}`;
  taken.add(out);
  return out;
}

/** Indices of the roles the build reports as covering no edge: they are kept as they are, not copied. */
function deadRoles(built: Built | undefined): Set<number> {
  const out = new Set<number>();
  for (const n of built?.arrangement.notices ?? []) {
    const m = /^role (\d+):/.exec(n);
    if (m) out.add(Number(m[1]));
  }
  return out;
}

function grow(r0: Recipe, n: number, m: number, dead: Set<number>): Recipe {
  const r = normalized(r0);
  const g = r.geometry;
  const [N, M] = g.repeat;
  const o = oldOf(g);
  const D: Off[] = [];
  for (let l = 0; l < Math.ceil(m / M); l++) for (let k = 0; k < Math.ceil(n / N); k++) D.push([k * N, l * M]);
  const inNew = (p: Vec2): boolean => p[0] < n - EPS && p[1] < m - EPS;

  // Which copies each user stroke gets: one per offset whose anchor lands in the new unit, and
  // only one per distinct curve (a periodic line's copies along itself coincide).
  const taken = new Set(g.strokes.map(s => s.id));
  const copies = new Map<string, Copy[]>();
  const dirs = new Map<string, Off | null>();
  for (const s of g.strokes) {
    const anchor = refPoint(firstRef(s));
    const dir = lineDir(s, [n, m]);
    dirs.set(s.id, dir);
    const list: Copy[] = [];
    for (const d of D) {
      if (!inNew(add(anchor, d))) continue;
      if (list.some(c => coincide(dir, c.off, d, n, m))) continue;
      list.push({ off: d, id: d[0] === 0 && d[1] === 0 ? s.id : freshId(s.id, d, taken) });
    }
    copies.set(s.id, list);
  }

  /** The new id carrying old stroke `id` shifted by `w` lattice units; null when no copy does (and not `nearest`). */
  const rename = (id: string, w: Off, nearest: boolean): string | null => {
    const sk = skel(id);
    if (sk) return `sk.${sk.fam}.${mod(sk.at[0] + w[0], n)}.${mod(sk.at[1] + w[1], m)}`;
    const list = copies.get(id);
    if (!list) return id; // an unknown stroke: the ref stays as it was (a notice before and after)
    const hit = list.find(c => coincide(dirs.get(id) ?? null, c.off, w, n, m));
    if (hit || !nearest) return hit?.id ?? null;
    // Only a non-multiple growth gets here: the copy nearest on the new period.
    const wrap = (x: number, p: number): number => { const y = mod(x, p); return y > p / 2 ? y - p : y; };
    let best = list[0], bd = Infinity;
    for (const c of list) {
      const dd = Math.hypot(wrap(c.off[0] - w[0], n), wrap(c.off[1] - w[1], m));
      if (dd < bd) { bd = dd; best = c; }
    }
    return best.id;
  };

  // An x-snap met stroke a's old translate t: in copy d it meets the copy carrying t + d.
  const xRef = (ref: Extract<SnapRef, { k: 'x' }>, d: Off): SnapRef => {
    const p = fromLattice(g.skeleton, ref.near);
    const ta = translatesOf(o, ref.a, p);
    const t1: Off = ta[0]?.t ?? [0, 0];
    let t2: Off;
    if (ref.a === ref.b) { // a stroke meeting its own translate: the two translates through the point
      const dir = lineDir(g.strokes.find(s => s.id === ref.a) ?? ({ kind: 'seg' } as Stroke), [N, M]);
      t2 = ta.find(x => !coincide(dir, t1, x.t, N, M))?.t ?? t1;
    } else {
      t2 = translatesOf(o, ref.b, p)[0]?.t ?? [0, 0];
    }
    return { k: 'x', a: rename(ref.a, add(t1, d) as Off, true)!, b: rename(ref.b, add(t2, d) as Off, true)!, near: clean(add(ref.near, d)) };
  };

  // A p-snap is stroke s's point at f in old translate t: in copy d it lies on the copy carrying
  // t + d. The translate is the whole old period from s's own point at f to `near`, not the
  // translate passing nearest: where copies of s touch, two pass through the point.
  const pRef = (ref: Extract<SnapRef, { k: 'p' }>, d: Off): SnapRef => {
    const at = fromLattice(g.skeleton, ref.near);
    const p0 = strokePoint(o.byId.get(ref.s), ref.f[0] / ref.f[1], g.skeleton.rotationDeg);
    let t: Off = translatesOf(o, ref.s, at)[0]?.t ?? [0, 0];
    if (p0) {
      const { A, B } = o.per, w: Vec2 = [at[0] - p0[0], at[1] - p0[1]], det = A[0] * B[1] - A[1] * B[0];
      t = [Math.round((w[0] * B[1] - w[1] * B[0]) / det) * N, Math.round((A[0] * w[1] - A[1] * w[0]) / det) * M];
    }
    return { k: 'p', s: rename(ref.s, add(t, d) as Off, true)!, f: ref.f, near: clean(add(ref.near, d)) };
  };

  const strokes: Stroke[] = [];
  for (const s of g.strokes) {
    for (const c of copies.get(s.id)!) {
      const moved = mapRefs(s, ref => (ref.k === 'g' ? { ...ref, i: ref.i + c.off[0], j: ref.j + c.off[1] } : ref.k === 'x' ? xRef(ref, c.off) : ref.k === 'f' ? { k: 'f', near: clean(add(ref.near, c.off)) } : pRef(ref, c.off)));
      strokes.push({ ...moved, id: c.id });
    }
  }

  // Erasures and roles: per copy, one fresh ref at the middle of the span the original removed or
  // covered, on every stroke copy through that point. A stroke that overlaps its own old translate
  // there (a seg longer than the period) had that part removed by the same erasure; now the
  // translate is another copy, so it gets the erasure too (same seq: one batch). One that found
  // no span (a notice) stays as it was, uncopied.
  const through = SAME_REL * o.minCell;
  const rewrite = <T>(span: Curve | null, stroke: string, make: (at: { stroke: string; near: Vec2 }) => T, keep: T): T[] => {
    if (!span) return [keep];
    const midMm = curveMid(span);
    const mid = toLattice(g.skeleton, midMm); // on the stroke itself (its period copy 0)
    const q: Off = [Math.floor(mid[0] / N + EPS) * N, Math.floor(mid[1] / M + EPS) * M];
    const near0: Vec2 = [mid[0] - q[0], mid[1] - q[1]];
    const ts = translatesOf(o, stroke, midMm).filter(x => x.d <= through).map(x => x.t);
    if (!ts.some(t => t[0] === 0 && t[1] === 0)) ts.unshift([0, 0]);
    const out: T[] = [];
    for (const d of D) {
      const near = add(near0, d);
      if (!inNew(near)) continue;
      const ids = new Set<string>();
      for (const t of ts) {
        const id = rename(stroke, [d[0] - q[0] + t[0], d[1] - q[1] + t[1]], false);
        if (id !== null) ids.add(id);
      }
      for (const id of ids) out.push(make({ stroke: id, near: clean(near) }));
    }
    return out;
  };
  const eSpans = erasureSpans(g);
  const erasures: EdgeRef[] = g.erasures.flatMap((e, k) => rewrite(eSpans[k], e.stroke, at => withSeq(at, e.seq), e));
  const rSpans = roleSpans(g);
  const roles: { at: EdgeRef; role: EdgeRole }[] = g.roles.flatMap((x, k) =>
    rewrite(dead.has(k) ? null : rSpans[k], x.at.stroke, at => ({ at: withSeq(at, x.at.seq), role: x.role }), x));

  return normalized({ ...r, geometry: { ...g, repeat: [n, m], strokes, erasures, roles } });
}

// ---------------------------------------------------------------------------------------------
// Shrinking

/** The whole-cell offset (lattice units) that shifts old stroke a's curves onto b's, or null when none does. */
function shiftBetween(o: Old, a: Resolved, b: Resolved): Off | null {
  if (a.curves.length !== b.curves.length || a.curves.length === 0 || a.closed !== b.closed) return null;
  const tol = SAME_REL * o.minCell;
  const anchor = (c: Curve): Vec2 => (c.kind === 'seg' ? c.a : c.c);
  const p = anchor(a.curves[0]), q = anchor(b.curves[0]);
  const lv = toLattice(o.g.skeleton, [q[0] - p[0], q[1] - p[1]]);
  const x = Math.round(lv[0]), y = Math.round(lv[1]);
  if (Math.abs(lv[0] - x) > 1e-6 || Math.abs(lv[1] - y) > 1e-6) return null;
  const v = fromLattice(o.g.skeleton, [x, y]);
  const close = (s: Vec2, t: Vec2): boolean => Math.hypot(s[0] - t[0], s[1] - t[1]) <= tol;
  const same = a.curves.every((c, k) => {
    const t = translate(c, v), d = b.curves[k];
    if (t.kind === 'seg' && d.kind === 'seg') return close(t.a, d.a) && close(t.b, d.b);
    if (t.kind === 'arc' && d.kind === 'arc') return close(t.c, d.c) && Math.abs(t.r - d.r) <= tol && Math.abs(t.t0 - d.t0) <= 1e-9 && Math.abs(t.t1 - d.t1) <= 1e-9;
    return false;
  });
  return same ? [x, y] : null;
}

/** b's curves are a's shifted by a period vector of the repeat (n, m) (offset 0 included). */
function translateOf(o: Old, a: Resolved, b: Resolved, n: number, m: number): boolean {
  const v = shiftBetween(o, a, b);
  return v !== null && mod(v[0], n) === 0 && mod(v[1], m) === 0;
}

function shrink(r0: Recipe, n: number, m: number): Recipe {
  const r = normalized(r0);
  const g = r.geometry;
  const [N, M] = g.repeat;
  const o = oldOf(g);
  // A cell owns its left and bottom sides: a point on x = 1 is in cell 1.
  const kept = (p: Vec2): boolean => mod(Math.floor(mod(p[0], N) + EPS), N) < n && mod(Math.floor(mod(p[1], M) + EPS), M) < m;

  // A periodic line is kept where it runs through a kept cell, wherever its refs lie: walk one line
  // period from its anchor and test the middle of every stretch between cell sides.
  const lineKept = (s: Stroke): boolean => {
    if (s.kind !== 'line') return false;
    const lp = strokeLinePeriod(s, [N, M]);
    if (!lp) return false;
    const p = refPoint(s.p), d: Off = [lp.du, lp.dv];
    const ts = [0, lp.k];
    for (const ax of [0, 1]) {
      if (d[ax] === 0) continue;
      const a = p[ax], b = p[ax] + lp.k * d[ax];
      for (let c = Math.ceil(Math.min(a, b)); c <= Math.floor(Math.max(a, b)); c++) ts.push((c - a) / d[ax]);
    }
    ts.sort((x, y) => x - y);
    for (let k = 0; k + 1 < ts.length; k++) {
      const t = (ts[k] + ts[k + 1]) / 2;
      if (ts[k + 1] - ts[k] > EPS && kept([p[0] + t * d[0], p[1] + t * d[1]])) return true;
    }
    return false;
  };
  const alive = new Map<string, boolean>(g.strokes.map(s => [s.id, refsOf(s).some(ref => kept(refPoint(ref))) || lineKept(s)]));
  const order = new Map(g.strokes.map((s, k) => [s.id, k]));
  /** What a ref to old stroke `id`, from the stroke at index `from`, names now; null: nothing. */
  const target = (id: string, from: number): string | null => {
    const sk = skel(id);
    if (sk) return `sk.${sk.fam}.${mod(sk.at[0], n)}.${mod(sk.at[1], m)}`;
    if (!order.has(id) || alive.get(id)) return id;
    const R = o.byId.get(id);
    if (!R) return null;
    for (const s of g.strokes) {
      if (order.get(s.id)! >= from) break;
      const S = o.byId.get(s.id);
      if (alive.get(s.id) && S && translateOf(o, R, S, n, m)) return s.id;
    }
    return null;
  };
  // A kept stroke that the shrink itself makes a translate of an earlier kept one (an offset that is
  // a period of the new repeat but not of the old) is the same curve now: it goes (a grown copy
  // spanning back into cell 0), and its refs, erasures and roles go to the earlier one. Only a
  // stroke with the same seq counts (grown copies share their original's; a user stroke is always
  // newer, and with one seq no erasure lies between them). A stroke drawn again in the very same
  // place (offset an old period, e.g. 0) is the user's and stays.
  const dupOf = new Map<string, string>();
  const kepts: Stroke[] = [];
  for (const s of g.strokes) {
    if (!alive.get(s.id)) continue;
    const S = o.byId.get(s.id);
    const twin = S && kepts.find(t => {
      const T = o.byId.get(t.id);
      const v = T && (t.guide === true) === (s.guide === true) && (t.seq ?? 0) === (s.seq ?? 0) ? shiftBetween(o, S, T) : null;
      // A line's copies also coincide when shifted along the line itself.
      const dir = s.kind === 'line' && t.kind === 'line' ? lineDir(s, [N, M]) : null;
      return v !== null && coincide(dir, [0, 0], v, n, m) && !coincide(dir, [0, 0], v, N, M);
    });
    if (twin) { alive.set(s.id, false); dupOf.set(s.id, twin.id); } else kepts.push(s);
  }
  // A stroke whose x- or p-snap names a removed stroke with no kept translate goes too, until none does.
  // (A p-snap moved to a kept translate keeps its fraction: the translate runs the same way.)
  for (let changed = true; changed;) {
    changed = false;
    g.strokes.forEach((s, k) => {
      if (!alive.get(s.id)) return;
      if (refsOf(s).some(ref => ref.k === 'x' ? target(ref.a, k) === null || target(ref.b, k) === null : ref.k === 'p' && target(ref.s, k) === null)) { alive.set(s.id, false); changed = true; }
    });
  }

  const small: Recipe = { ...r, geometry: { ...g, repeat: [n, m] } };
  const shiftOf = new Map<string, Off>();
  const strokes: Stroke[] = [];
  g.strokes.forEach((s, k) => {
    if (!alive.get(s.id)) return;
    const renamed = mapRefs(s, ref => (ref.k === 'g' || ref.k === 'f' ? ref : ref.k === 'x' ? { ...ref, a: target(ref.a, k)!, b: target(ref.b, k)! } : { ...ref, s: target(ref.s, k)! }));
    const out = normalizeStroke(small, renamed);
    const p0 = refPoint(firstRef(renamed)), p1 = refPoint(firstRef(out));
    shiftOf.set(s.id, [Math.round(p1[0] - p0[0]), Math.round(p1[1] - p0[1])]);
    strokes.push(out);
  });

  // A kept erasure or role moves to the middle of its span, following its stroke's re-normalisation.
  // One on a dropped duplicate goes to the stroke it duplicates when that middle lies in a kept cell
  // (else it is removed cells' content). One on any other removed stroke goes.
  const reduce = (p: Vec2): Vec2 => clean([p[0] - Math.floor(p[0] / n + EPS) * n, p[1] - Math.floor(p[1] / m + EPS) * m]);
  const refFor = (span: Curve | null, at: EdgeRef): EdgeRef | null => {
    const mid = span ? toLattice(g.skeleton, curveMid(span)) : at.near;
    const sk = skel(at.stroke);
    if (sk) return sk.at[0] < n && sk.at[1] < m ? { ...at, near: clean(mid) } : null;
    if (!order.has(at.stroke)) return at;
    if (alive.get(at.stroke)) return { ...at, near: clean(add(mid, shiftOf.get(at.stroke) ?? [0, 0])) };
    const twin = dupOf.get(at.stroke);
    return twin !== undefined && kept(mid) ? { ...at, stroke: twin, near: reduce(mid) } : null;
  };
  // The same ref twice in one edit (a retargeted one meeting its twin's own copy) is one ref.
  const sameAt = (a: EdgeRef, b: EdgeRef): boolean => {
    if (a.stroke !== b.stroke || a.seq !== b.seq) return false;
    const p = reduce(a.near), q = reduce(b.near);
    return Math.abs(p[0] - q[0]) <= 1e-9 && Math.abs(p[1] - q[1]) <= 1e-9;
  };
  const eSpans = erasureSpans(g);
  const erasures: EdgeRef[] = [];
  g.erasures.forEach((e, k) => { const at = refFor(eSpans[k], e); if (at && !erasures.some(x => sameAt(x, at))) erasures.push(at); });
  const rSpans = roleSpans(g);
  const roles: { at: EdgeRef; role: EdgeRole }[] = [];
  g.roles.forEach((x, k) => {
    const at = refFor(rSpans[k], x.at);
    if (at && !roles.some(y => y.role === x.role && sameAt(y.at, at))) roles.push({ ...x, at });
  });
  return { ...small, geometry: { ...small.geometry, strokes, erasures, roles } };
}

// ---------------------------------------------------------------------------------------------

/**
 * Repeat n × m, 1..MAX_REPEAT (6) each. Growing needs `built`, the current build of r; missing or stale gives
 * { error: 'stale' } (the UI retries when the build lands). See the header for what is kept.
 */
export function setRepeat(r: Recipe, n: number, m: number, built?: Built): Result {
  if (![n, m].every(x => Number.isInteger(x) && x >= 1 && x <= MAX_REPEAT)) return { error: 'repeat-range' };
  const [N, M] = r.geometry.repeat;
  if (n === N && m === M) return { recipe: r };
  const grows = n > N || m > M;
  if (grows && (!built || !same(built.geometry, r.geometry))) return { error: 'stale' };
  try {
    let cur = r;
    if (n < N || m < M) cur = shrink(cur, Math.min(n, N), Math.min(m, M));
    if (grows) cur = grow(cur, n, m, cur === r ? deadRoles(built) : new Set());
    validateGeometry(cur.geometry);
    return { recipe: cur };
  } catch (e) {
    if (e instanceof GeometryError) return { error: e.code };
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// A repeat change that met a stale build waits for the build of the recipe it was made for. It is
// tried once, when that build lands while that recipe (the same history entry) is still the
// present; undo, redo, any other commit, or a failed build of that recipe drops it.

export interface PendingRepeat { n: number; m: number; base: Recipe } // a deferred.ts Tied intent
type Step = { result: Result | null; pending: PendingRepeat | null };

/**
 * A repeat request from the UI on the present r. A 'stale' result becomes the one pending request
 * (replacing any older one), with no error shown, unless `failed` (the last failed build) is r's
 * own: then no build of r is coming and nothing waits. Anything else clears it.
 */
export function requestRepeat(r: Recipe, n: number, m: number, built: Built | null, failed?: Geometry | null): Step {
  const result = setRepeat(r, n, m, built ?? undefined);
  if (!('error' in result && result.error === 'stale')) return { result, pending: null };
  return { result: null, pending: failed && same(failed, r.geometry) ? null : { n, m, base: r } };
}

/** The present is now r (an edit, undo or redo): the pending request survives only on its own base. */
export function presentRepeat(pending: PendingRepeat | null, r: Recipe): PendingRepeat | null {
  return onPresent(pending, r);
}

/**
 * A build landed; r is the present. The build of the pending request's base, while the base is
 * still the present, tries it again, once (a second 'stale' is reported, not re-queued); a build of
 * some other recipe leaves it waiting; a present other than the base drops it.
 */
export function retryRepeat(pending: PendingRepeat | null, r: Recipe, built: Built): Step {
  const next = onBuild(pending, r, built.geometry, true);
  if (!pending || next === 'drop') return { result: null, pending: null };
  if (next === 'wait') return { result: null, pending };
  return { result: setRepeat(r, pending.n, pending.m, built), pending: null };
}

/** A build of `geometry` failed; r is the present. A failed build of the base drops the request. */
export function failedRepeat(pending: PendingRepeat | null, r: Recipe, geometry: Geometry): PendingRepeat | null {
  return onBuild(pending, r, geometry, false) === 'wait' ? pending : null;
}
