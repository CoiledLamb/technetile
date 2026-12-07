import { describe, expect, test } from 'vitest';
import { hitEdge, type EdgeHit, type GuideHit } from '../../src/editor/hit';
import { eraseEdge, eraseWhole } from '../../src/editor/tools/erase';
import { GREY_CUBE, nextSeq, sameRecipe, type Recipe } from '../../src/editor/recipe';
import { buildArrangement, intersectionSnapCandidates, type Arrangement, type Geometry, type Stroke, type Vec2 } from '../../src/kernel';
import { g, seg, arc } from '../kernel/helpers';
import { starters } from './starters';

const recipeOf = (geometry: Geometry): Recipe => ({ version: 1, geometry, snapDensity: 2 });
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

  test('a referenced stroke becomes a guide with a higher seq and nothing breaks', () => {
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
    expect(s1.seq!).toBeGreaterThan(u1.seq!);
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

  test('guides: a hit finds the guide; unreferenced is deleted, referenced is a no-op', () => {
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
    expect(sameRecipe(eraseWhole(r2, arr2, { kind: 'guide', stroke: 'u1', curves: [], mid: [150, 150], distMm: 0 }), r2)).toBe(true);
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
