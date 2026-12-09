// Erase: one edge (an erasure per stroke it comes from) or a whole line. Pure ES2022, no DOM;
// the pointer and key wiring lives in src/ui/input.ts.

import { periodVectors, skeletonStrokes, toLattice, type Arrangement, type EdgeRef, type SnapRef, type Stroke, type Vec2 } from '../../kernel/index';
import { erasureSpans } from '../../kernel/instantiate';
import { curveMid, spanPieces, type EdgeHit, type GuideHit } from '../hit';
import { nextSeq, type Recipe } from '../recipe';

/** Strokes that name `id` in one of their snap refs (an x-snap's a or b). */
export function referencedBy(strokes: Stroke[], id: string): boolean {
  const names = (r: SnapRef | undefined): boolean => r !== undefined && (r.k === 'x' ? r.a === id || r.b === id : r.k === 'p' && r.s === id);
  return strokes.some(s => s.id !== id && (s.kind === 'arc' ? [s.c, s.r, s.from, s.to] : 'dir' in s ? [s.p] : [s.p, s.q]).some(names));
}

/** A lattice `near` for a point in mm (no -0: it must survive JSON and deep equality). */
export function nearOf(r: Recipe, mid: Vec2): Vec2 {
  const near = toLattice(r.geometry.skeleton, mid);
  return [near[0] + 0, near[1] + 0];
}

/**
 * Keeps the erasures `extra` that still find an edge after `base` and the ones before them: a piece
 * that is a period copy of one already erased finds nothing (a build notice), so it goes.
 */
function live(r: Recipe, base: EdgeRef[], extra: EdgeRef[]): EdgeRef[] {
  if (extra.length === 0) return base;
  const old = r.geometry.erasures;
  const spans = erasureSpans({ ...r.geometry, erasures: [...old, ...base, ...extra] });
  return [...base, ...extra.filter((_, k) => spans[old.length + base.length + k] !== null)];
}

/** One erasure per stroke of each real planar piece in `pieces`, at the piece's middle. */
function pieceErasures(r: Recipe, arr: Arrangement, pieces: Iterable<number>, seq: number, only?: string[]): EdgeRef[] {
  const out: EdgeRef[] = [];
  for (const id of pieces) {
    const pe = arr.planar.edges[id];
    if (pe.virtual) continue;
    const near = nearOf(r, curveMid(pe.curve));
    for (const stroke of new Set([pe.stroke, ...pe.mergedFrom])) if (!only || only.includes(stroke)) out.push({ stroke, near, seq });
  }
  return out;
}

/**
 * The erasures that remove one whole torus edge: for each span of its chain (the run spanPieces
 * returns), one ref per stroke the span carries, at the middle of one of its pieces, all stamped
 * `seq`; plus one for each other piece of the span that the first leaves standing (a span that
 * wraps the cell seam is two pieces of the one stroke). This is also what merging faces erases.
 */
export function edgeErasures(r: Recipe, arr: Arrangement, torusEdge: number, seq: number): EdgeRef[] {
  const te = arr.torus.edges[torusEdge];
  const out: EdgeRef[] = [];
  const rest: number[] = [];
  const done = new Set<number>();
  for (const p of te.pieces) {
    const pe = arr.planar.edges[p.edge];
    if (pe.virtual || done.has(p.edge)) continue;
    const span = spanPieces(arr, { torusEdge, planarEdge: p.edge });
    for (const id of span) done.add(id);
    rest.push(...span.filter(id => id !== p.edge));
    out.push(...pieceErasures(r, arr, [p.edge], seq));
  }
  return live(r, out, pieceErasures(r, arr, rest, seq));
}

/**
 * The edge hit, erased: one erasure per contributing stroke at the edge's midpoint, all stamped
 * alike. Given the arrangement, also the rest of the highlighted span (see edgeErasures).
 */
export function eraseEdge(r: Recipe, hit: EdgeHit, arr?: Arrangement): Recipe {
  if (hit.strokes.length === 0) return r;
  const near = nearOf(r, hit.mid);
  const seq = nextSeq(r);
  const base = hit.strokes.map(stroke => ({ stroke, near, seq }));
  const erasures = arr ? live(r, base, pieceErasures(r, arr, spanPieces(arr, hit).filter(id => id !== hit.planarEdge), seq, hit.strokes)) : base;
  return { ...r, geometry: { ...r.geometry, erasures: [...r.geometry.erasures, ...erasures] } };
}

export const dropOf = (r: Recipe, id: string): Recipe => ({
  ...r,
  geometry: {
    ...r.geometry,
    strokes: r.geometry.strokes.filter(s => s.id !== id),
    erasures: r.geometry.erasures.filter(e => e.stroke !== id),
    roles: r.geometry.roles.filter(x => x.at.stroke !== id),
  },
});

/** A skeleton line is never deleted: it is erased along every piece of every torus edge that carries one of `ids`, as one edit. */
function eraseSkeleton(r: Recipe, arr: Arrangement, ids: string[]): Recipe {
  const seq = nextSeq(r);
  const want = new Set(ids);
  const found: EdgeRef[] = [];
  for (const e of arr.torus.edges) {
    const mine = e.strokes.filter(s => want.has(s));
    if (mine.length === 0) continue;
    const real = e.pieces.map(p => p.edge).filter(p => !arr.planar.edges[p].virtual);
    for (const id of mine) {
      const own = real.filter(p => arr.planar.edges[p].stroke === id || arr.planar.edges[p].mergedFrom.includes(id));
      if (own.length > 0) found.push(...pieceErasures(r, arr, own, seq, [id]));
      else if (real.length > 0) found.push({ stroke: id, near: nearOf(r, curveMid(arr.planar.edges[real[0]].curve)), seq });
    }
  }
  const erasures = live(r, [], found);
  return erasures.length === 0 ? r : { ...r, geometry: { ...r.geometry, erasures: [...r.geometry.erasures, ...erasures] } };
}

const LINE_EPS = 1e-9;

/**
 * The skeleton strokes on the same straight run as `id` through the whole repeat (each cell's line
 * is its own stroke, `sk.<family>.<i>.<j>`): walking from its ends, each next member of its family,
 * in some period copy, that carries on from where the last ended in the same direction. A brick's
 * head joints, offset row to row, stay one cell each.
 */
export function skeletonLine(r: Recipe, id: string): string[] {
  const g = r.geometry;
  const strokes = skeletonStrokes(g.skeleton, g.repeat);
  const lat = (s: Stroke): [Vec2, Vec2] | null => {
    if (s.kind !== 'seg' || s.p.k !== 'g' || s.q.k !== 'g') return null;
    const f = (x: SnapRef & { k: 'g' }): Vec2 => [x.i + x.u[0] / x.u[1], x.j + x.v[0] / x.v[1]];
    return [f(s.p), f(s.q)];
  };
  const me = strokes.find(s => s.id === id);
  const fam = id.split('.')[1];
  const m = me && lat(me);
  if (!m) return [id];
  const { A, B } = periodVectors(g.skeleton, g.repeat);
  const o = toLattice(g.skeleton, [0, 0]);
  const la = toLattice(g.skeleton, A), lb = toLattice(g.skeleton, B);
  const pa: Vec2 = [la[0] - o[0], la[1] - o[1]], pb: Vec2 = [lb[0] - o[0], lb[1] - o[1]];
  const members = strokes.filter(s => s.id.split('.')[1] === fam).map(s => ({ id: s.id, seg: lat(s) })).filter((x): x is { id: string; seg: [Vec2, Vec2] } => x.seg !== null);
  const same = (a: Vec2, b: Vec2): boolean => Math.abs(a[0] - b[0]) <= LINE_EPS && Math.abs(a[1] - b[1]) <= LINE_EPS;
  // The copy of a family member (shifted by whole periods) that starts (end 0) or ends (end 1) at x, if any.
  const at = (x: Vec2, end: 0 | 1): { id: string; seg: [Vec2, Vec2] } | null => {
    for (const f of members) {
      const e = f.seg[end];
      // x − e must be a whole-period shift k·pa + l·pb
      const det = pa[0] * pb[1] - pa[1] * pb[0];
      const w: Vec2 = [x[0] - e[0], x[1] - e[1]];
      const k = Math.round((w[0] * pb[1] - w[1] * pb[0]) / det), l = Math.round((pa[0] * w[1] - pa[1] * w[0]) / det);
      const t: Vec2 = [k * pa[0] + l * pb[0], k * pa[1] + l * pb[1]];
      if (same(w, t)) return { id: f.id, seg: [[f.seg[0][0] + t[0], f.seg[0][1] + t[1]], [f.seg[1][0] + t[0], f.seg[1][1] + t[1]]] };
    }
    return null;
  };
  // Walk the straight chain both ways from this cell's segment: each next segment starts where the
  // last ended, in the same direction; it stops at a corner where the line does not go on, or once round.
  const d: Vec2 = [m[1][0] - m[0][0], m[1][1] - m[0][1]];
  const out = new Set<string>([id]);
  for (const dir of [1, -1] as const) {
    let x: Vec2 = dir === 1 ? m[1] : m[0];
    for (let n = 0; n < strokes.length; n++) {
      const nx = at(x, dir === 1 ? 0 : 1);
      if (!nx) break;
      const nd: Vec2 = [nx.seg[1][0] - nx.seg[0][0], nx.seg[1][1] - nx.seg[0][1]];
      if (!same(nd, d) || out.has(nx.id)) break;
      out.add(nx.id);
      x = dir === 1 ? nx.seg[1] : nx.seg[0];
    }
  }
  return [...out];
}

/** Every skeleton line erased, as one edit (grid snaps come from the lattice, so they stay). */
export function clearSkeleton(r: Recipe, arr: Arrangement): Recipe {
  const ids = new Set<string>();
  for (const e of arr.torus.edges) for (const s of e.strokes) if (s.startsWith('sk.')) ids.add(s);
  return ids.size === 0 ? r : eraseSkeleton(r, arr, [...ids]);
}

/**
 * Erase the whole line the hit belongs to. An edge from several strokes picks the newest user
 * stroke, else its skeleton line. A user stroke nothing refers to is deleted (with its erasures and
 * roles); a referenced one becomes a guide, keeping its seq. A skeleton line gets erasures, along
 * the whole straight line through the repeat (skeletonLine). A guide is deleted; what hung on it
 * keeps its points, fixed (removeGuide).
 */
export function wholeStroke(hit: EdgeHit | GuideHit): string | undefined {
  return hit.kind === 'guide' ? hit.stroke : [...hit.strokes].reverse().find(s => !s.startsWith('sk.')) ?? hit.strokes[0];
}

export function eraseWhole(r: Recipe, arr: Arrangement, hit: EdgeHit | GuideHit): Recipe {
  const strokes = r.geometry.strokes;
  const id = wholeStroke(hit);
  if (id === undefined) return r;
  if (id.startsWith('sk.')) return eraseSkeleton(r, arr, skeletonLine(r, id));
  const s = strokes.find(x => x.id === id);
  if (!s) return r;
  const used = referencedBy(strokes, id);
  if (!used) return dropOf(r, id);
  if (s.guide) return removeGuide(r, id);
  // It keeps its seq: that is its place in drawing history (as toggleGuide), so promoting it back
  // cuts the erasures made since exactly as before.
  const kept = dropOf(r, id).geometry;
  return { ...r, geometry: { ...kept, strokes: strokes.map(x => (x.id === id ? { ...x, guide: true } : x)) } };
}

/** Every ref in stroke s, through f. */
function mapRefs(s: Stroke, f: (r: SnapRef) => SnapRef): Stroke {
  if (s.kind === 'arc') return { ...s, c: f(s.c), r: f(s.r), ...(s.from ? { from: f(s.from) } : {}), ...(s.to ? { to: f(s.to) } : {}) };
  if ('dir' in s) return { ...s, p: f(s.p) };
  return { ...s, p: f(s.p), q: f(s.q) };
}

/**
 * Deletes guide `id`. Every x- or p-snap that named it becomes a fixed point where it stands now
 * (its `near`, lattice coords), so strokes drawn on the guide stay put; they then follow the cell's
 * size but no longer the construction (a later aspect change can open a gap there).
 */
export function removeGuide(r: Recipe, id: string): Recipe {
  const names = (x: SnapRef): boolean => (x.k === 'x' && (x.a === id || x.b === id)) || (x.k === 'p' && x.s === id);
  const strokes = r.geometry.strokes.filter(s => s.id !== id).map(s => mapRefs(s, x => (names(x) && (x.k === 'x' || x.k === 'p') ? { k: 'f', near: [x.near[0] + 0, x.near[1] + 0] } : x)));
  const kept = dropOf(r, id).geometry;
  return { ...r, geometry: { ...kept, strokes } };
}

/** Deletes every guide nothing hangs on (one edit; a guide freed by another's going goes too). */
export function tidyGuides(r: Recipe): Recipe {
  let cur = r;
  for (;;) {
    const unused = cur.geometry.strokes.find(s => s.guide && !referencedBy(cur.geometry.strokes, s.id));
    if (!unused) return cur;
    cur = dropOf(cur, unused.id);
  }
}
