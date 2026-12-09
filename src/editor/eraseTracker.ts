// Which arrangement an erase aims at, and which torus edges were already erased against it. An
// erase never waits for a build: it hits the last good arrangement (what is on screen) and the
// erasures, being refs, apply to the present recipe whatever the arrangement. Torus edges erased
// since that arrangement are skipped, so one cannot be erased twice (a second erasure on the same
// spot would pick a neighbouring span). A new arrangement starts clean. Pure ES2022.

import type { Arrangement, Vec2 } from '../kernel/index';
import { curveMid, hitEdge, spanPieces, strokeKey, type EdgeHit, type GuideHit } from './hit';
import { sameRecipe, type Recipe } from './recipe';
import { wholeStroke } from './tools/erase';

export interface EraseTarget { arr: Arrangement; r: Recipe }
export interface EraseTracker {
  /** The last good arrangement and a recipe for it; the erased set resets only when that build is the present's. */
  target(arr: Arrangement, builtGeometry: Recipe['geometry'], present: Recipe): EraseTarget;
  /** The nearest hit not yet erased, nothing claimed. */
  peek(t: EraseTarget, cursor: Vec2, maxMm: number): EdgeHit | GuideHit | null;
  /** peek, and the edge (or with `whole`, every edge of its line) counts as erased. */
  take(t: EraseTarget, cursor: Vec2, maxMm: number, whole: boolean): EdgeHit | GuideHit | null;
  /** Forget everything erased (undo and redo change the recipe under it). */
  reset(): void;
}

const SAME_MM = 1e-3;
// An erased span is remembered by what it is (each planar piece's strokes and midpoint, up to whole
// periods), not by an id: ids differ between builds, and a stale build still shows the edge.
interface Gone { key: string; p: Vec2 }

/** `guidesHidden`: while it says so, guides are not hit (what is not drawn cannot be erased). */
export function createEraseTracker(guidesHidden: () => boolean = () => false): EraseTracker {
  let cur: Arrangement | null = null;
  let erased: Gone[] = [];
  const isGone = (arr: Arrangement, planarEdge: number): boolean => {
    const { A, B } = arr.period;
    const det = A[0] * B[1] - A[1] * B[0];
    const k = strokeKey(arr, planarEdge);
    const mid = curveMid(arr.planar.edges[planarEdge].curve);
    return erased.some(g => {
      if (g.key !== k) return false;
      const dx = mid[0] - g.p[0], dy = mid[1] - g.p[1];
      const u = (dx * B[1] - dy * B[0]) / det, v = (A[0] * dy - A[1] * dx) / det;
      const ru = u - Math.round(u), rv = v - Math.round(v);
      return Math.hypot(ru * A[0] + rv * B[0], ru * A[1] + rv * B[1]) <= SAME_MM;
    });
  };
  const peek: EraseTracker['peek'] = (t, cursor, maxMm) => {
    // Any guide can go (one other strokes hang on leaves them fixed points: removeGuide), unless hidden.
    const hit = hitEdge(t.arr, t.r, cursor, maxMm, guidesHidden() ? () => true : undefined);
    return hit?.kind === 'edge' && isGone(t.arr, hit.planarEdge) ? null : hit;
  };
  return {
    target(arr, builtGeometry, present) {
      const r = { ...present, geometry: builtGeometry };
      if (arr !== cur) { cur = arr; if (sameRecipe(r, present)) erased = []; }
      return { arr, r };
    },
    peek,
    take(t, cursor, maxMm, whole) {
      const hit = peek(t, cursor, maxMm);
      if (hit?.kind === 'edge') {
        const mark = (id: number): void => { erased.push({ key: strokeKey(t.arr, id), p: curveMid(t.arr.planar.edges[id].curve) }); };
        for (const id of spanPieces(t.arr, hit)) mark(id);
        const id = whole ? wholeStroke(hit) : undefined;
        if (id) t.arr.planar.edges.forEach((e, k) => { if (!e.virtual && (e.stroke === id || e.mergedFrom.includes(id))) mark(k); });
      }
      return hit;
    },
    reset() { erased = []; },
  };
}
