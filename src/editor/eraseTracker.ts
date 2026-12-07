// Which arrangement an erase aims at, and which torus edges were already erased against it. An
// erase never waits for a build: it hits the last good arrangement (what is on screen) and the
// erasures, being refs, apply to the present recipe whatever the arrangement. Torus edges erased
// since that arrangement are skipped, so one cannot be erased twice (a second erasure on the same
// spot would pick a neighbouring span). A new arrangement starts clean. Pure ES2022.

import type { Arrangement, Vec2 } from '../kernel/index';
import { hitEdge, type EdgeHit, type GuideHit } from './hit';
import type { Recipe } from './recipe';
import { wholeStroke } from './tools/erase';

export interface EraseTarget { arr: Arrangement; r: Recipe }
export interface EraseTracker {
  /** The last good arrangement and a recipe for it; a new arrangement resets what was erased. */
  target(arr: Arrangement, builtGeometry: Recipe['geometry'], present: Recipe): EraseTarget;
  /** The nearest hit not yet erased, nothing claimed. */
  peek(t: EraseTarget, cursor: Vec2, maxMm: number): EdgeHit | GuideHit | null;
  /** peek, and the edge (or with `whole`, every edge of its line) counts as erased. */
  take(t: EraseTarget, cursor: Vec2, maxMm: number, whole: boolean): EdgeHit | GuideHit | null;
}

export function createEraseTracker(): EraseTracker {
  let cur: Arrangement | null = null;
  const erased = new Set<number>();
  const peek: EraseTracker['peek'] = (t, cursor, maxMm) => {
    const hit = hitEdge(t.arr, t.r, cursor, maxMm);
    return hit?.kind === 'edge' && t.arr === cur && erased.has(hit.torusEdge) ? null : hit;
  };
  return {
    target(arr, builtGeometry, present) {
      if (arr !== cur) { cur = arr; erased.clear(); }
      return { arr, r: { ...present, geometry: builtGeometry } };
    },
    peek,
    take(t, cursor, maxMm, whole) {
      const hit = peek(t, cursor, maxMm);
      if (hit?.kind === 'edge' && t.arr === cur) {
        erased.add(hit.torusEdge);
        const id = whole ? wholeStroke(hit) : undefined;
        if (id) for (const e of t.arr.torus.edges) if (e.strokes.includes(id)) erased.add(e.id);
      }
      return hit;
    },
  };
}
