// What the cursor points at: the nearest real edge or guide within reach, from the cached
// arrangement (no worker round trip). Pure ES2022.

import { resolveStrokes } from '../kernel/instantiate';
import { bbox, closestParam, pointAt, type Curve } from '../kernel/curves';
import type { Arrangement, Vec2 } from '../kernel/index';
import type { Recipe } from './recipe';

export interface EdgeHit { kind: 'edge'; torusEdge: number; planarEdge: number; strokes: string[]; mid: Vec2 /* mm, base copy */; copy: [number, number]; distMm: number }
export interface GuideHit { kind: 'guide'; stroke: string; curves: Curve[] /* the guide, mm, base copy */; mid: Vec2 /* on the hit curve */; distMm: number }

interface Cache { box: [Vec2, Vec2][]; torusOf: Int32Array; guideBox: [Vec2, Vec2][]; guideIds: string[] | null }
const caches = new WeakMap<Arrangement, Cache>();

function cacheOf(arr: Arrangement): Cache {
  let c = caches.get(arr);
  if (c) return c;
  const torusOf = new Int32Array(arr.planar.edges.length).fill(-1);
  for (const e of arr.torus.edges) for (const p of e.pieces) torusOf[p.edge] = e.id;
  c = { box: arr.planar.edges.map(e => bbox(e.curve)), torusOf, guideBox: arr.guides.map(bbox), guideIds: null };
  caches.set(arr, c);
  return c;
}

/** The stroke id of each curve of arr.guides, in order (resolveStrokes is what the build used). */
function guideIds(arr: Arrangement, r: Recipe, c: Cache): string[] {
  if (c.guideIds) return c.guideIds;
  const ids: string[] = [];
  for (const s of resolveStrokes(r.geometry).resolved) if (s.guide) for (let k = 0; k < s.curves.length; k++) ids.push(s.stroke);
  c.guideIds = ids.length === arr.guides.length ? ids : arr.guides.map(() => '');
  return c.guideIds;
}

/** A point on the curve at half its arc length (not the chord midpoint: off the curve for an arc). */
export function curveMid(c: Curve): Vec2 {
  return c.kind === 'seg' ? pointAt(c, 0.5) : pointAt(c, (c.t0 + c.t1) / 2);
}

/** Every (i, j) with the curve's box shifted by iA + jB meeting the square cursor ± maxMm. */
function copiesNear(period: Arrangement['period'], box: [Vec2, Vec2], cursor: Vec2, maxMm: number): [number, number][] {
  const { A, B } = period;
  const det = A[0] * B[1] - A[1] * B[0];
  const lo: Vec2 = [cursor[0] - maxMm - box[1][0], cursor[1] - maxMm - box[1][1]];
  const hi: Vec2 = [cursor[0] + maxMm - box[0][0], cursor[1] + maxMm - box[0][1]];
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
  for (const [x, y] of [[lo[0], lo[1]], [hi[0], lo[1]], [lo[0], hi[1]], [hi[0], hi[1]]]) {
    const i = (x * B[1] - y * B[0]) / det, j = (A[0] * y - A[1] * x) / det;
    i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
  }
  const out: [number, number][] = [];
  for (let i = Math.floor(i0); i <= Math.ceil(i1); i++) for (let j = Math.floor(j0); j <= Math.ceil(j1); j++) out.push([i, j]);
  return out;
}

/** Distance from the cursor to c in its nearest period copy within maxMm; null if none. */
function nearest(period: Arrangement['period'], c: Curve, box: [Vec2, Vec2], cursor: Vec2, maxMm: number): { d: number; copy: [number, number] } | null {
  let best: { d: number; copy: [number, number] } | null = null;
  const { A, B } = period;
  for (const [i, j] of copiesNear(period, box, cursor, maxMm)) {
    const q: Vec2 = [cursor[0] - i * A[0] - j * B[0], cursor[1] - i * A[1] - j * B[1]];
    const d = closestParam(c, q).dist;
    if (d <= maxMm && (!best || d < best.d)) best = { d, copy: [i, j] };
  }
  return best;
}

/**
 * The nearest real planar edge, or guide, within maxMm of the cursor (mm, any period copy); the
 * nearest wins and an edge beats a guide at equal distance. `r` is the recipe `arr` was built from.
 * Guides whose stroke `skipGuide` names are passed over, as if not there.
 */
export function hitEdge(arr: Arrangement, r: Recipe, cursor: Vec2, maxMm: number, skipGuide?: (stroke: string) => boolean): EdgeHit | GuideHit | null {
  if (!(maxMm > 0)) return null;
  const c = cacheOf(arr);
  let edge: { id: number; d: number; copy: [number, number] } | null = null;
  arr.planar.edges.forEach((e, id) => {
    if (e.virtual || c.torusOf[id] < 0) return;
    const n = nearest(arr.period, e.curve, c.box[id], cursor, maxMm);
    if (n && (!edge || n.d < edge.d)) edge = { id, d: n.d, copy: n.copy };
  });
  let guide: { k: number; d: number } | null = null;
  const skipIds = skipGuide && arr.guides.length > 0 ? guideIds(arr, r, c) : null;
  arr.guides.forEach((cv, k) => {
    if (skipIds && skipGuide!(skipIds[k])) return;
    const n = nearest(arr.period, cv, c.guideBox[k], cursor, maxMm);
    if (n && (!guide || n.d < guide.d)) guide = { k, d: n.d };
  });
  const e = edge as { id: number; d: number; copy: [number, number] } | null;
  const gd = guide as { k: number; d: number } | null;
  const ids = gd ? guideIds(arr, r, c) : [];
  const gStroke = gd ? ids[gd.k] : '';
  if (gd && gStroke && (!e || gd.d < e.d - 1e-9)) { // a guide with no known stroke falls through to the edge
    return { kind: 'guide', stroke: gStroke, curves: arr.guides.filter((_, k) => ids[k] === gStroke), mid: curveMid(arr.guides[gd.k]), distMm: gd.d };
  }
  if (!e) return null;
  const pe = arr.planar.edges[e.id];
  return {
    kind: 'edge', torusEdge: c.torusOf[e.id], planarEdge: e.id,
    strokes: [pe.stroke, ...pe.mergedFrom.filter(s => s !== pe.stroke)],
    mid: curveMid(pe.curve), copy: e.copy, distMm: e.d,
  };
}

/** The strokes a planar edge carries, as one comparable key. */
export function strokeKey(arr: Arrangement, planarEdge: number): string {
  const e = arr.planar.edges[planarEdge];
  return [...new Set([e.stroke, ...e.mergedFrom])].sort().join('|');
}

/**
 * The planar edges one erasure removes with the hit one: the run of its torus edge's chain, either
 * way, that carries the same strokes. Overlapping curves are cut where each other ends, so a
 * different stroke set is a different span even where the chain goes on smoothly. Virtual pieces
 * (F's sides) are walked through, never returned.
 */
export function spanPieces(arr: Arrangement, hit: Pick<EdgeHit, 'torusEdge' | 'planarEdge'>): number[] {
  const te = arr.torus.edges[hit.torusEdge];
  const n = te.pieces.length;
  const at = te.pieces.findIndex(p => p.edge === hit.planarEdge);
  if (at < 0) return [hit.planarEdge];
  const key = strokeKey(arr, hit.planarEdge);
  const real = (k: number): number => te.pieces[(k + n) % n].edge;
  const same = (k: number): boolean => arr.planar.edges[real(k)].virtual !== false || strokeKey(arr, real(k)) === key;
  const out = new Set<number>([hit.planarEdge]);
  const walk = (dir: 1 | -1): void => {
    for (let s = 1; s < n; s++) {
      const k = at + dir * s;
      if (!te.closed && (k < 0 || k >= n)) return;
      if (!same(k)) return;
      if (!arr.planar.edges[real(k)].virtual) out.add(real(k));
    }
  };
  walk(1); walk(-1);
  return [...out];
}
