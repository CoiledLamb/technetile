import { describe, expect, test } from 'vitest';
import { createEraseTracker } from '../../src/editor/eraseTracker';
import type { EdgeHit } from '../../src/editor/hit';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { eraseEdge } from '../../src/editor/tools/erase';
import { buildArrangement } from '../../src/kernel';
import { starters } from './starters';

const carrying = (arr: ReturnType<typeof buildArrangement>, id: string) => arr.torus.edges.filter(e => e.strokes.includes(id));

describe('erase tracker', () => {
  const arr = buildArrangement(GREY_CUBE.geometry);
  const v = carrying(arr, 'sk.v.0.0')[0], h = carrying(arr, 'sk.h.0.0')[0];

  test('a second erase before the rebuild lands applies, on the stale arrangement', () => {
    const tr = createEraseTracker();
    let present: Recipe = GREY_CUBE;
    const t1 = tr.target(arr, GREY_CUBE.geometry, present);
    const h1 = tr.take(t1, v.midpoint, 5, false) as EdgeHit;
    present = eraseEdge(present, h1);
    const t2 = tr.target(arr, GREY_CUBE.geometry, present); // the present moved on, the build did not
    expect(t2.arr).toBe(arr);
    const h2 = tr.take(t2, h.midpoint, 5, false) as EdgeHit;
    expect(h2.kind).toBe('edge');
    present = eraseEdge(present, h2);
    expect(present.geometry.erasures).toHaveLength(2);
    const after = buildArrangement(present.geometry);
    expect(after.torus.edges.filter(e => e.strokes.length > 0)).toHaveLength(0);
  });

  test('the same torus edge is not erased twice', () => {
    const tr = createEraseTracker();
    const t = tr.target(arr, GREY_CUBE.geometry, GREY_CUBE);
    expect(tr.take(t, v.midpoint, 5, false)).not.toBeNull();
    expect(tr.take(t, v.midpoint, 5, false)).toBeNull();
    expect(tr.peek(t, v.midpoint, 5)).toBeNull();
  });

  test('the set resets when a new arrangement lands', () => {
    const tr = createEraseTracker();
    const t = tr.target(arr, GREY_CUBE.geometry, GREY_CUBE);
    tr.take(t, v.midpoint, 5, false);
    const fresh = buildArrangement(GREY_CUBE.geometry);
    const t2 = tr.target(fresh, GREY_CUBE.geometry, GREY_CUBE);
    expect(tr.take(t2, v.midpoint, 5, false)).not.toBeNull();
  });

  test('a whole-line erase claims every edge of the line', () => {
    const rb = starters.find(s => s.name === 'running-bond.json')!.geometry;
    const a = buildArrangement(rb);
    const edges = carrying(a, 'sk.h.0.0');
    expect(edges.length).toBeGreaterThanOrEqual(2);
    const tr = createEraseTracker();
    const t = tr.target(a, rb, { ...GREY_CUBE, geometry: rb });
    expect(tr.take(t, edges[0].midpoint, 5, true)).not.toBeNull();
    expect(tr.take(t, edges[1].midpoint, 5, false)).toBeNull();
  });

  test('a stale build still showing the erased edge does not reset the set; the matching build does', () => {
    const tr = createEraseTracker();
    const t = tr.target(arr, GREY_CUBE.geometry, GREY_CUBE);
    const first = tr.take(t, v.midpoint, 5, false) as EdgeHit;
    const present = eraseEdge(GREY_CUBE, first);
    const stale = buildArrangement(GREY_CUBE.geometry); // started before the erasure, lands after it
    const ts = tr.target(stale, GREY_CUBE.geometry, present);
    expect(tr.take(ts, v.midpoint, 5, false)).toBeNull();
    const done = buildArrangement(present.geometry);
    tr.target(done, present.geometry, present); // the present's own build clears it
    const again = tr.target(stale, present.geometry, present); // (an arrangement still showing the edge, for the check)
    expect(tr.take(again, v.midpoint, 5, false)).not.toBeNull();
  });

  test('reset (undo, redo) frees the erased edges', () => {
    const tr = createEraseTracker();
    const t = tr.target(arr, GREY_CUBE.geometry, GREY_CUBE);
    tr.take(t, v.midpoint, 5, false);
    expect(tr.peek(t, v.midpoint, 5)).toBeNull();
    tr.reset();
    expect(tr.take(t, v.midpoint, 5, false)).not.toBeNull();
  });
});
