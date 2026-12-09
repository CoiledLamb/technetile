import { describe, expect, test } from 'vitest';
import { DEFAULT_SURFACE } from '../../src/editor/surface';
import { curveMid, hitEdge, spanPieces, type EdgeHit, type GuideHit } from '../../src/editor/hit';
import { length as curveLength, type Curve } from '../../src/kernel/curves';
import { clearSkeleton, eraseEdge, eraseWhole, skeletonLine, tidyGuides } from '../../src/editor/tools/erase';
import { GREY_CUBE, nextSeq, sameRecipe, type Recipe } from '../../src/editor/recipe';
import { buildArrangement, intersectionSnapCandidates, type Arrangement, type Geometry, type Stroke, type Vec2 } from '../../src/kernel';
import { g, seg, arc } from '../kernel/helpers';
import { starters } from './starters';

const recipeOf = (geometry: Geometry): Recipe => ({ version: 1, geometry, snapDensity: 2, surface: DEFAULT_SURFACE });
const withStrokes = (r: Recipe, strokes: Stroke[]): Recipe => ({ ...r, geometry: { ...r.geometry, strokes: [...r.geometry.strokes, ...strokes] } });
const stamp = (s: Stroke, seq: number): Stroke => ({ ...s, seq });
const carrying = (arr: Arrangement, id: string) => arr.torus.edges.filter(e => e.strokes.includes(id));
const edgeHitAt = (arr: Arrangement, r: Recipe, e: { midpoint: Vec2 }): EdgeHit => {
  const h = hitEdge(arr, r, e.midpoint, 5);
  if (!h || h.kind !== 'edge') throw new Error('no edge hit');
  return h;
};
const runningBond = (): Recipe => recipeOf(starters.find(s => s.name === 'running-bond.json')!.geometry);
const noticesOf = (r: Recipe): string[] => buildArrangement(r.geometry).notices;

describe('erase', () => {
  test('planks by erasing: the vertical joint of the grey cube leaves 1 face wrapping once', () => {
    const arr = buildArrangement(GREY_CUBE.geometry);
    const v = carrying(arr, 'sk.v.0.0');
    expect(v).toHaveLength(1);
    const hit = edgeHitAt(arr, GREY_CUBE, v[0]);
    expect(hit.strokes).toContain('sk.v.0.0');
    const next = eraseEdge(GREY_CUBE, hit);
    expect(next.geometry.erasures).toHaveLength(1);
    expect(next.geometry.erasures[0].seq).toBe(nextSeq(GREY_CUBE));
    const after = buildArrangement(next.geometry);
    expect(after.torus.faces).toHaveLength(1);
    expect(after.torus.faces[0].wraps).toHaveLength(1);
  });

  test('drop 1/2 whole line: eraseWhole on sk.h.0.0 leaves no edge carrying it, in one change', () => {
    const r = runningBond();
    const arr = buildArrangement(r.geometry);
    const before = carrying(arr, 'sk.h.0.0');
    expect(before.length).toBeGreaterThanOrEqual(2);
    const hit = edgeHitAt(arr, r, before[0]);
    const next = eraseWhole(r, arr, hit);
    expect(next.geometry.strokes).toEqual(r.geometry.strokes); // skeleton lines are never deleted
    expect(next.geometry.erasures.length).toBe(before.length);
    const after = buildArrangement(next.geometry);
    expect(carrying(after, 'sk.h.0.0')).toHaveLength(0);
    expect(after.notices).toEqual(arr.notices);
  });

  test('a referenced stroke becomes a guide, keeping its seq, and nothing breaks', () => {
    const u1 = stamp(seg('u1', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])), 1);
    let r = withStrokes(GREY_CUBE, [u1]);
    const cand = intersectionSnapCandidates(r.geometry, [[-10, -10], [310, 310]])
      .find(c => c.ref.k === 'x' && (c.ref.a === 'u1' || c.ref.b === 'u1'));
    expect(cand).toBeDefined();
    r = withStrokes(r, [stamp(seg('u2', g(0, 0, [0, 1], [1, 2]), cand!.ref), 2)]);
    const arr = buildArrangement(r.geometry);
    const hit = hitEdge(arr, r, [150, 75], 5);
    expect(hit?.kind).toBe('edge');
    const next = eraseWhole(r, arr, hit as EdgeHit);
    const s1 = next.geometry.strokes.find(s => s.id === 'u1')!;
    expect(s1.guide).toBe(true);
    expect(s1.seq).toBe(u1.seq); // seq is its place in drawing history (the T10 ruling for toggleGuide)
    expect(next.geometry.strokes.some(s => s.id === 'u2')).toBe(true);
    const after = buildArrangement(next.geometry);
    expect(after.notices).toEqual(arr.notices);
    expect(after.notices.some(n => n.includes('u2'))).toBe(false);
    expect(after.guides.length).toBeGreaterThan(0);
  });

  test('an unreferenced stroke is deleted with its erasures and roles', () => {
    let r = withStrokes(GREY_CUBE, [stamp(seg('u1', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])), 1)]);
    const arr = buildArrangement(r.geometry);
    const hit = hitEdge(arr, r, [150, 150], 5) as EdgeHit;
    expect(hit.strokes).toContain('u1');
    r = eraseEdge(r, hit);
    expect(r.geometry.erasures.some(e => e.stroke === 'u1')).toBe(true);
    r = { ...r, geometry: { ...r.geometry, roles: [{ at: { stroke: 'u1', near: [0.5, 0.5], seq: 3 }, role: 'inlay' }] } };
    const arr2 = buildArrangement(r.geometry);
    const next = eraseWhole(r, arr2, { kind: 'edge', torusEdge: 0, planarEdge: 0, strokes: ['u1'], mid: [150, 150], copy: [0, 0], distMm: 0 });
    expect(next.geometry.strokes.some(s => s.id === 'u1')).toBe(false);
    expect(next.geometry.erasures.some(e => e.stroke === 'u1')).toBe(false);
    expect(next.geometry.roles).toHaveLength(0);
  });

  test('a merged edge: erasing where a stroke overlaps sk.v erases both and the edge goes', () => {
    const r = withStrokes(GREY_CUBE, [stamp(seg('u1', g(0, 0, [0, 1], [0, 1]), g(0, 0, [0, 1], [1, 1])), 1)]);
    const arr = buildArrangement(r.geometry);
    const merged = arr.torus.edges.filter(e => e.strokes.includes('sk.v.0.0') && e.strokes.includes('u1'));
    expect(merged).toHaveLength(1);
    const hit = edgeHitAt(arr, r, merged[0]);
    const next = eraseEdge(r, hit);
    expect(next.geometry.erasures.map(e => e.stroke).sort()).toEqual(['sk.v.0.0', 'u1']);
    expect(new Set(next.geometry.erasures.map(e => e.seq)).size).toBe(1);
    const after = buildArrangement(next.geometry);
    expect(carrying(after, 'sk.v.0.0')).toHaveLength(0);
    expect(carrying(after, 'u1')).toHaveLength(0);
  });

  test('seq: a stroke drawn across an erased span leaves it erased', () => {
    const arr = buildArrangement(GREY_CUBE.geometry);
    const hit = edgeHitAt(arr, GREY_CUBE, carrying(arr, 'sk.v.0.0')[0]);
    let r = eraseEdge(GREY_CUBE, hit);
    const across = stamp(seg('u9', g(-1, 0, [1, 2], [1, 2]), g(0, 0, [1, 2], [1, 2])), nextSeq(r));
    r = withStrokes(r, [across]);
    const after = buildArrangement(r.geometry);
    expect(carrying(after, 'sk.v.0.0')).toHaveLength(0);
    expect(carrying(after, 'u9').length).toBeGreaterThan(0);
  });

  test('guides: a hit finds the guide; unreferenced is deleted, referenced goes and freezes what hung on it', () => {
    const r = withStrokes(GREY_CUBE, [stamp({ ...seg('u1', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])), guide: true }, 1)]);
    const arr = buildArrangement(r.geometry);
    const hit = hitEdge(arr, r, [152, 150], 5) as GuideHit;
    expect(hit).toMatchObject({ kind: 'guide', stroke: 'u1' });
    expect(hit.curves).toHaveLength(1);
    expect(eraseWhole(r, arr, hit).geometry.strokes.some(s => s.id === 'u1')).toBe(false);
    const cand = intersectionSnapCandidates(r.geometry, [[-10, -10], [310, 310]]).find(c => c.ref.k === 'x' && (c.ref.a === 'u1' || c.ref.b === 'u1'));
    // a stroke whose endpoint is an x-snap on the guide
    expect(cand).toBeDefined();
    const r2 = withStrokes(r, [stamp(seg('u2', g(0, 0, [0, 1], [0, 1]), cand!.ref), 2)]);
    const arr2 = buildArrangement(r2.geometry);
    const r3 = eraseWhole(r2, arr2, { kind: 'guide', stroke: 'u1', curves: [], mid: [150, 150], distMm: 0 });
    expect(r3.geometry.strokes.map(s => s.id)).toEqual(['u2']);
    const u2 = r3.geometry.strokes[0];
    expect(u2.kind === 'seg' && u2.q).toEqual({ k: 'f', near: (cand!.ref as { near: [number, number] }).near });
    const before = buildArrangement(r2.geometry), after = buildArrangement(r3.geometry);
    expect(after.notices).toEqual([]);
    expect(after.torus.faces.length).toBe(before.torus.faces.length);
  });

  test('tidyGuides deletes every unused guide, chains included, and keeps the ones in use', () => {
    const G = (id: string, p: Parameters<typeof g>, q: Parameters<typeof g>, seq: number): Stroke => stamp({ ...seg(id, g(...p), g(...q)), guide: true }, seq);
    let r = withStrokes(GREY_CUBE, [G('u1', [0, 0, [1, 2], [0, 1]], [0, 0, [1, 2], [1, 1]], 1), G('u2', [0, 0, [0, 1], [1, 2]], [0, 0, [1, 1], [1, 2]], 2)]);
    const x = intersectionSnapCandidates(r.geometry, [[-10, -10], [310, 310]]).find(c => c.ref.k === 'x' && [c.ref.a, c.ref.b].sort().join() === 'u1,u2')!;
    r = withStrokes(r, [stamp({ ...seg('u3', x.ref, g(0, 0, [1, 1], [1, 1])), guide: true }, 3), stamp(seg('u4', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 2], [0, 1])), 4)]);
    // u3 hangs on u1 and u2 but nothing hangs on u3: all three guides go; u4 is no guide
    expect(tidyGuides(r).geometry.strokes.map(s => s.id)).toEqual(['u4']);
    const kept = withStrokes(r, [stamp(seg('u5', x.ref, g(0, 0, [0, 1], [1, 1])), 5)]);
    expect(tidyGuides(kept).geometry.strokes.map(s => s.id)).toEqual(['u1', 'u2', 'u4', 'u5']);
  });
});

describe('hit', () => {
  const arr = buildArrangement(GREY_CUBE.geometry);
  const v = carrying(arr, 'sk.v.0.0')[0];
  const piece = arr.planar.edges[v.pieces.find(p => !arr.planar.edges[p.edge].virtual)!.edge].curve;
  const mid: Vec2 = piece.kind === 'seg' ? [(piece.a[0] + piece.b[0]) / 2, (piece.a[1] + piece.b[1]) / 2] : [0, 0];

  test('2 mm from an edge hits within maxMm 5; 6 mm misses', () => {
    const near = hitEdge(arr, GREY_CUBE, [mid[0] + 2, mid[1]], 5);
    expect(near).toMatchObject({ kind: 'edge', torusEdge: v.id });
    expect((near as EdgeHit).distMm).toBeCloseTo(2, 6);
    expect(hitEdge(arr, GREY_CUBE, [mid[0] + 6, mid[1]], 5)).toBeNull();
  });

  test('across F: a cursor one period away finds the edge in the neighbour copy; mid stays in the base copy', () => {
    const { A } = arr.period;
    const h = hitEdge(arr, GREY_CUBE, [mid[0] + 2 + A[0], mid[1] + A[1]], 5) as EdgeHit;
    expect(h.torusEdge).toBe(v.id);
    expect(h.copy).toEqual([1, 0]);
    expect(h.mid[0]).toBeCloseTo(mid[0], 6);
    expect(h.mid[1]).toBeCloseTo(mid[1], 6);
  });

  test('an arc edge has its mid on the circle, not on the chord', () => {
    const r = withStrokes(GREY_CUBE, [stamp(arc('c', g(0, 0, [1, 2], [1, 2]), g(0, 0, [3, 4], [1, 2])), 1)]);
    const a = buildArrangement(r.geometry);
    const e = carrying(a, 'c')[0];
    const h = edgeHitAt(a, r, e);
    expect(Math.hypot(h.mid[0] - 150, h.mid[1] - 150)).toBeCloseTo(75, 6);
    const after = buildArrangement(eraseEdge(r, h).geometry);
    expect(carrying(after, 'c')).toHaveLength(0);
  });

  test('no-op: nothing in reach', () => {
    expect(hitEdge(arr, GREY_CUBE, [mid[0] + 100, mid[1]], 5)).toBeNull();
  });
});

describe('coincident curves split each other and erase as one', () => {
  const C = g(0, 0, [1, 2], [1, 2]), R = g(0, 0, [3, 4], [1, 2]); // centre (150,150), r 75
  const P0 = R, P90 = g(0, 0, [1, 2], [3, 4]), P180 = g(0, 0, [1, 4], [1, 2]), P270 = g(0, 0, [1, 2], [1, 4]);
  const circ = (id: string, seq: number): Stroke => stamp(arc(id, C, R), seq);
  const part = (id: string, seq: number, from: typeof P0, to: typeof P0): Stroke => stamp({ ...arc(id, C, R), from, to }, seq);
  // Planar pieces (torus edges chain through smooth vertices whatever strokes they carry): the real
  // pieces carrying id, optionally also carrying `also`, and their total length.
  const pieces = (arr: Arrangement, id: string, also?: string) => arr.planar.edges.filter(e => {
    const ss = [e.stroke, ...e.mergedFrom];
    return !e.virtual && ss.includes(id) && (also === undefined || ss.includes(also));
  });
  const total = (es: { curve: Curve }[]): number => es.reduce((a, e) => a + curveLength(e.curve), 0);
  const hitPiece = (arr: Arrangement, r: Recipe, e: { curve: Curve }): EdgeHit => {
    const h = hitEdge(arr, r, curveMid(e.curve), 2);
    if (!h || h.kind !== 'edge') throw new Error('no edge hit');
    return h;
  };

  test('an arc on a full circle splits it; the shared quarter is one merged edge and erases as one', () => {
    const r = withStrokes(GREY_CUBE, [circ('u1', 1), part('u2', 2, P0, P90)]);
    const arr = buildArrangement(r.geometry);
    const shared = pieces(arr, 'u1', 'u2');
    expect(total(shared)).toBeCloseTo(Math.PI / 2 * 75, 4);
    expect(total(pieces(arr, 'u1'))).toBeCloseTo(2 * Math.PI * 75, 4);
    expect(pieces(arr, 'u1').length).toBeGreaterThan(shared.length); // split at the arc's ends
    const next = eraseEdge(r, hitPiece(arr, r, shared[0]));
    const after = buildArrangement(next.geometry);
    expect(pieces(after, 'u2')).toHaveLength(0);
    expect(total(pieces(after, 'u1'))).toBeCloseTo(1.5 * Math.PI * 75, 4);
  });

  test('a segment on the middle third of an sk.h edge splits it; the outer thirds stay', () => {
    const r: Recipe = { ...withStrokes(GREY_CUBE, [stamp(seg('u1', g(0, 0, [1, 3], [0, 1]), g(0, 0, [2, 3], [0, 1])), 1)]), snapDensity: 3 };
    const arr = buildArrangement(r.geometry);
    const shared = pieces(arr, 'sk.h.0.0', 'u1');
    expect(total(shared)).toBeCloseTo(100, 4);
    expect(total(pieces(arr, 'sk.h.0.0'))).toBeCloseTo(300, 4);
    const after = buildArrangement(eraseEdge(r, hitPiece(arr, r, shared[0])).geometry);
    expect(pieces(after, 'u1')).toHaveLength(0);
    expect(total(pieces(after, 'sk.h.0.0'))).toBeCloseTo(200, 4);
  });

  test('two arcs on one circle overlapping partway split at all four ends and erase the overlap as one', () => {
    const r = withStrokes(GREY_CUBE, [part('u1', 1, P0, P180), part('u2', 2, P90, P270)]);
    const arr = buildArrangement(r.geometry);
    const shared = pieces(arr, 'u1', 'u2');
    expect(total(shared)).toBeCloseTo(Math.PI / 2 * 75, 4);
    expect(total(pieces(arr, 'u1'))).toBeCloseTo(Math.PI * 75, 4);
    expect(total(pieces(arr, 'u2'))).toBeCloseTo(Math.PI * 75, 4);
    const after = buildArrangement(eraseEdge(r, hitPiece(arr, r, shared[0])).geometry);
    expect(pieces(after, 'u1', 'u2')).toHaveLength(0);
    expect(total(pieces(after, 'u1'))).toBeCloseTo(Math.PI / 2 * 75, 4);
    expect(total(pieces(after, 'u2'))).toBeCloseTo(Math.PI / 2 * 75, 4);
  });

  test('the span an erase removes is the run of equal strokes, not the whole smooth chain', () => {
    const r = withStrokes(GREY_CUBE, [circ('u1', 1), part('u2', 2, P0, P90)]);
    const arr = buildArrangement(r.geometry);
    const h = hitPiece(arr, r, pieces(arr, 'u1', 'u2')[0]);
    expect(total(spanPieces(arr, h).map(i => arr.planar.edges[i]))).toBeCloseTo(Math.PI / 2 * 75, 4);
  });
});

test('erasing offers every guide, referenced ones too (they go and freeze what hung on them); hidden guides are never hit', async () => {
  const { createEraseTracker } = await import('../../src/editor/eraseTracker');
  const r = withStrokes(GREY_CUBE, [stamp({ ...seg('u1', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])), guide: true }, 1)]);
  const cand = intersectionSnapCandidates(r.geometry, [[-10, -10], [310, 310]]).find(c => c.ref.k === 'x' && (c.ref.a === 'u1' || c.ref.b === 'u1'))!;
  const r2 = withStrokes(r, [stamp(seg('u2', g(0, 0, [0, 1], [0, 1]), cand.ref), 2)]);
  const arr2 = buildArrangement(r2.geometry);
  const tr = createEraseTracker();
  const t = tr.target(arr2, r2.geometry, r2);
  expect(tr.peek(t, [152, 150], 5)).toMatchObject({ kind: 'guide', stroke: 'u1' });
  let hidden = true;
  const th = createEraseTracker(() => hidden);
  const t2 = th.target(arr2, r2.geometry, r2);
  expect(th.peek(t2, [152, 150], 5)).toBeNull(); // nothing else within reach there
  expect(th.peek(t2, [151, 4], 5)).toMatchObject({ kind: 'edge' }); // the edge beyond the hidden guide
  hidden = false;
  expect(th.peek(t2, [152, 150], 5)).toMatchObject({ kind: 'guide' });
});

test('whole-erasing a skeleton line after its crossing is gone clears the span that wraps the seam', () => {
  // panel and fillet: periodic lines at 1/6 and 5/6 both ways; erase sk.h whole, then sk.v whole.
  // Once sk.h is gone, sk.v's pieces 250..300 and 0..50 are one torus edge across the cell seam.
  const L = (id: string, p: Parameters<typeof g>, q: Parameters<typeof g>): Stroke => ({ id, kind: 'line', p: g(...p), q: g(...q), seq: Number(id.slice(1)) });
  let r = withStrokes(GREY_CUBE, [
    L('u1', [0, -1, [1, 6], [1, 1]], [0, 0, [1, 6], [1, 1]]),
    L('u2', [-1, 0, [1, 1], [1, 6]], [0, 0, [1, 1], [1, 6]]),
    L('u3', [0, -1, [5, 6], [1, 1]], [0, 0, [5, 6], [1, 1]]),
    L('u4', [-1, 0, [1, 1], [5, 6]], [0, 0, [1, 1], [5, 6]]),
  ]);
  for (const id of ['sk.h.0.0', 'sk.v.0.0']) {
    const arr = buildArrangement(r.geometry);
    const e = carrying(arr, id);
    expect(e.length).toBeGreaterThan(0);
    r = eraseWhole(r, arr, edgeHitAt(arr, r, e[0]));
  }
  const after = buildArrangement(r.geometry);
  expect(carrying(after, 'sk.h.0.0')).toHaveLength(0);
  expect(carrying(after, 'sk.v.0.0')).toHaveLength(0);
  expect(after.torus.faces).toHaveLength(4);
});

test('erasing one edge that wraps the cell seam removes all of it', () => {
  const L = (id: string, p: Parameters<typeof g>, q: Parameters<typeof g>): Stroke => ({ id, kind: 'line', p: g(...p), q: g(...q), seq: Number(id.slice(1)) });
  let r = withStrokes(GREY_CUBE, [
    L('u1', [0, -1, [1, 6], [1, 1]], [0, 0, [1, 6], [1, 1]]),
    L('u2', [-1, 0, [1, 1], [1, 6]], [0, 0, [1, 1], [1, 6]]),
  ]);
  let arr = buildArrangement(r.geometry);
  r = eraseWhole(r, arr, edgeHitAt(arr, r, carrying(arr, 'sk.h.0.0')[0]));
  arr = buildArrangement(r.geometry);
  const v = carrying(arr, 'sk.v.0.0');
  expect(v).toHaveLength(1);
  r = eraseEdge(r, edgeHitAt(arr, r, v[0]), arr);
  const after = buildArrangement(r.geometry);
  expect(carrying(after, 'sk.v.0.0')).toHaveLength(0);
  expect(after.notices).toEqual([]);
});

describe('whole skeleton lines and clearing', () => {
  const grid = (lattice: 'square' | 'triangle' | 'hexagon', repeat: [number, number], drop: [number, number] = [0, 1]): Recipe =>
    recipeOf({ ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, lattice, drop }, repeat });

  test('4×4 □: shift-erasing one cell\'s horizontal clears that row across the repeat, one edit', () => {
    const r = grid('square', [4, 4]);
    expect(skeletonLine(r, 'sk.h.1.2').sort()).toEqual(['sk.h.0.2', 'sk.h.1.2', 'sk.h.2.2', 'sk.h.3.2']);
    expect(skeletonLine(r, 'sk.v.3.0').sort()).toEqual(['sk.v.3.0', 'sk.v.3.1', 'sk.v.3.2', 'sk.v.3.3']);
    const arr = buildArrangement(r.geometry);
    const next = eraseWhole(r, arr, edgeHitAt(arr, r, carrying(arr, 'sk.h.1.2')[0]));
    expect(new Set(next.geometry.erasures.map(e => e.seq)).size).toBe(1);
    const after = buildArrangement(next.geometry);
    for (let i = 0; i < 4; i++) expect(carrying(after, `sk.h.${i}.2`)).toHaveLength(0);
    expect(carrying(after, 'sk.h.0.1').length).toBeGreaterThan(0);
    expect(after.notices).toEqual([]);
  });

  test('drop ½: head joints are offset row to row, so a vertical stays one cell; courses still run whole', () => {
    const r = grid('square', [2, 2], [1, 2]);
    expect(skeletonLine(r, 'sk.v.0.0')).toEqual(['sk.v.0.0']);
    expect(skeletonLine(r, 'sk.h.0.1').sort()).toEqual(['sk.h.0.1', 'sk.h.1.1']);
  });

  test('△ 3×3: a line of each family runs through the repeat', () => {
    const r = grid('triangle', [3, 3]);
    expect(skeletonLine(r, 'sk.a.0.1').sort()).toEqual(['sk.a.0.1', 'sk.a.1.1', 'sk.a.2.1']);
    expect(skeletonLine(r, 'sk.c.0.0').length).toBeGreaterThan(1);
  });

  test('clearSkeleton leaves one face and no notices, on every lattice, in one edit', () => {
    for (const [l, rep] of [['square', [4, 4]], ['triangle', [2, 2]], ['hexagon', [2, 2]]] as const) {
      const r = grid(l, [rep[0], rep[1]]);
      const next = clearSkeleton(r, buildArrangement(r.geometry));
      expect(new Set(next.geometry.erasures.map(e => e.seq)).size).toBe(1);
      const after = buildArrangement(next.geometry);
      expect([l, after.torus.faces.length, after.notices]).toEqual([l, 1, []]);
    }
  });

  test('clearSkeleton keeps user strokes', () => {
    const u1 = stamp(seg('u1', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 1])), 1);
    const r = withStrokes(GREY_CUBE, [u1]);
    const next = clearSkeleton(r, buildArrangement(r.geometry));
    expect(next.geometry.strokes).toEqual(r.geometry.strokes);
    expect(carrying(buildArrangement(next.geometry), 'u1').length).toBeGreaterThan(0);
  });
});
