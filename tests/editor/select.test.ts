import { describe, expect, test } from 'vitest';
import { DEFAULT_SURFACE } from '../../src/editor/surface';
import { hitEdge } from '../../src/editor/hit';
import { GREY_CUBE, nextSeq, type Recipe } from '../../src/editor/recipe';
import { sceneOf } from '../../src/editor/scene';
import { mergeFaces, rearm, selectAt, setRole, toggleGuide } from '../../src/editor/tools/select';
import { buildArrangement, type Arrangement, type Geometry, type Stroke } from '../../src/kernel';
import { g, seg } from '../kernel/helpers';
import { starters } from './starters';

const REACH = 5; // mm
const startRecipe = (name: string): Recipe => ({ version: 1, geometry: starters.find(s => s.name === name)!.geometry, snapDensity: 2, surface: DEFAULT_SURFACE });
const build = (r: Recipe): Arrangement => buildArrangement(r.geometry);
const withStrokes = (r: Recipe, strokes: Stroke[]): Recipe => ({ ...r, geometry: { ...r.geometry, strokes: [...r.geometry.strokes, ...strokes] } });
const carrying = (arr: Arrangement, id: string) => arr.torus.edges.filter(e => e.strokes.includes(id));
const vertical = (): Recipe => GREY_CUBE;
const verticalEdges = (arr: Arrangement): number[] => selectAt(arr, GREY_CUBE, carrying(arr, 'sk.v.0.0')[0].midpoint, true, REACH).edges; // the square's class holds the horizontal joint too

describe('selectAt', () => {
  test('class select: a basketweave piece selects its class of 8 faces; single selects 1', () => {
    const r = startRecipe('basketweave.json');
    const arr = build(r);
    const p = arr.torus.faces[3].interiorPoint;
    const all = selectAt(arr, r, p, false, REACH);
    expect(all.faces).toHaveLength(8);
    expect(all.edges).toEqual([]);
    expect(all.single).toBe(false);
    expect(all.face).toBe(3);
    const one = selectAt(arr, r, p, true, REACH);
    expect(one.faces).toEqual([3]);
    expect(one.single).toBe(true);
  });

  test('edge select: near a herringbone joint selects that joint\'s edge class', () => {
    const r = startRecipe('herringbone.json');
    const arr = build(r);
    const e = arr.torus.edges[0];
    const sel = selectAt(arr, r, e.midpoint, false, REACH);
    const cls = arr.classified.edgeClass[e.id];
    expect(sel.faces).toEqual([]);
    expect(sel.edges).toEqual(arr.torus.edges.filter(x => arr.classified.edgeClass[x.id] === cls).map(x => x.id));
    expect(sel.edges).toContain(e.id);
    expect(sel.edges.length).toBeGreaterThan(1);
    expect(selectAt(arr, r, e.midpoint, true, REACH).edges).toEqual([e.id]);
  });

  test('an edge wins over the face under it; beyond reach the face is picked', () => {
    const r = startRecipe('basketweave.json');
    const arr = build(r);
    const e = arr.torus.edges.find(x => x.left !== x.right)!;
    expect(selectAt(arr, r, e.midpoint, false, REACH).edges).toContain(e.id);
    expect(selectAt(arr, r, arr.torus.faces[0].interiorPoint, false, 1e-9).faces).toHaveLength(8);
  });

  test('stroke: a user stroke is named, a skeleton line is not, a guide selects no edge', () => {
    const u1 = { ...seg('u1', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])), seq: 1 };
    const r = withStrokes(GREY_CUBE, [u1]);
    const arr = build(r);
    expect(selectAt(arr, r, [150, 150], false, REACH).stroke).toBe('u1');
    const sk = carrying(arr, 'sk.v.0.0')[0];
    expect(selectAt(arr, r, sk.midpoint, false, REACH).stroke).toBeUndefined();
    const gr = withStrokes(GREY_CUBE, [{ ...u1, guide: true }]);
    const garr = build(gr);
    expect(hitEdge(garr, gr, [150, 150], REACH)?.kind).toBe('guide');
    const sel = selectAt(garr, gr, [150, 150], false, REACH);
    expect(sel.edges).toEqual([]);
    expect(sel.faces).toEqual([]);
    expect(sel.stroke).toBe('u1');
  });
});

describe('setRole', () => {
  test('groove on the grey cube\'s vertical joint class gives one physical piece wrapping along A', () => {
    const arr = build(vertical());
    const edges = verticalEdges(arr);
    expect(edges).toHaveLength(1);
    const next = setRole(vertical(), arr, edges, 'groove');
    expect(next.geometry.roles).toHaveLength(1);
    expect(next.geometry.roles[0].at.seq).toBe(nextSeq(vertical()));
    const after = build(next);
    expect(after.classified.physicalPieces).toHaveLength(1);
    expect(after.classified.physicalPieces[0].wraps).toHaveLength(1);
    expect(Math.abs(after.classified.physicalPieces[0].wraps[0][0])).toBe(1);
    expect(after.classified.physicalPieces[0].wraps[0][1] + 0).toBe(0);
    expect(after.notices).toEqual(arr.notices);
  });

  test('the same role again is the same recipe; joint where none was set is too', () => {
    const arr = build(vertical());
    const edges = verticalEdges(arr);
    expect(setRole(vertical(), arr, edges, 'joint')).toBe(vertical());
    const r2 = setRole(vertical(), arr, edges, 'groove');
    const arr2 = build(r2);
    expect(setRole(r2, arr2, verticalEdges(arr2), 'groove')).toBe(r2);
  });

  test('changing the role replaces the entry instead of stacking', () => {
    const arr = build(vertical());
    const r2 = setRole(vertical(), arr, verticalEdges(arr), 'groove');
    const arr2 = build(r2);
    const r3 = setRole(r2, arr2, verticalEdges(arr2), 'inlay');
    expect(r3.geometry.roles).toHaveLength(1);
    const arr3 = build(r3);
    expect(arr3.classified.edgeRoles[carrying(arr3, 'sk.v.0.0')[0].id]).toBe('inlay');
    const r4 = setRole(r3, arr3, verticalEdges(arr3), 'joint');
    const arr4 = build(r4);
    expect(arr4.classified.edgeRoles[carrying(arr4, 'sk.v.0.0')[0].id]).toBe('joint');
  });

  test('the role survives a later stroke that cuts the edge', () => {
    const arr = build(vertical());
    const r2 = setRole(vertical(), arr, verticalEdges(arr), 'groove');
    const cut = { ...seg('u9', g(0, 0, [0, 1], [1, 2]), g(0, 0, [1, 1], [1, 2])), seq: nextSeq(r2) };
    const r3 = withStrokes(r2, [cut]);
    const after = build(r3);
    const parts = carrying(after, 'sk.v.0.0');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(after.classified.edgeRoles[p.id]).toBe('groove');
    // a later role on one part leaves the other as it was, and keeps the old entry
    const r4 = setRole(r3, after, [parts[0].id], 'inlay');
    expect(r4.geometry.roles).toHaveLength(2);
    const a4 = build(r4);
    const roles = carrying(a4, 'sk.v.0.0').map(p => a4.classified.edgeRoles[p.id]).sort();
    expect(roles).toEqual(['groove', 'inlay']);
  });

  test('roles on several torus edges share one seq; an empty list is a no-op', () => {
    const r = startRecipe('herringbone.json');
    const arr = build(r);
    const sel = selectAt(arr, r, arr.torus.edges[0].midpoint, false, REACH);
    const next = setRole(r, arr, sel.edges, 'inlay');
    expect(next.geometry.roles).toHaveLength(sel.edges.length);
    expect(new Set(next.geometry.roles.map(x => x.at.seq)).size).toBe(1);
    const after = build(next);
    expect(after.notices).toEqual(arr.notices);
    for (const id of sel.edges) expect(after.classified.edgeRoles[after.torus.edges.findIndex(x => x.id === id)]).toBe('inlay');
    expect(setRole(r, arr, [], 'inlay')).toBe(r);
  });
});

describe('mergeFaces', () => {
  test('two adjacent basketweave planks become one face, and only their shared edges go', () => {
    const r = startRecipe('basketweave.json');
    const arr = build(r);
    const e = arr.torus.edges.find(x => x.left !== x.right)!;
    const next = mergeFaces(r, arr, e.left, e.right);
    expect(next.geometry.erasures.length).toBeGreaterThan(r.geometry.erasures.length);
    const added = next.geometry.erasures.slice(r.geometry.erasures.length);
    expect(new Set(added.map(x => x.seq)).size).toBe(1);
    expect(added[0].seq).toBe(nextSeq(r));
    const after = build(next);
    expect(arr.torus.faces).toHaveLength(8);
    expect(after.torus.faces).toHaveLength(7);
    expect(after.torus.faces.map(f => Math.round(f.areaMm2)).sort((a, b) => a - b)).toEqual([20000, 20000, 20000, 20000, 20000, 20000, 40000]);
    expect(after.notices).toEqual(arr.notices);
  });

  test('every adjacent pair merges to one face, across F\'s sides too', () => {
    const r = startRecipe('basketweave.json');
    const arr = build(r);
    const pairs = new Set(arr.torus.edges.filter(x => x.left !== x.right).map(x => `${Math.min(x.left, x.right)},${Math.max(x.left, x.right)}`));
    expect(pairs.size).toBeGreaterThan(1);
    for (const p of pairs) {
      const [a, b] = p.split(',').map(Number);
      const after = build(mergeFaces(r, arr, a, b));
      expect(after.torus.faces).toHaveLength(7);
    }
  });

  test('the same face, or faces that share no edge, change nothing', () => {
    const r = startRecipe('basketweave.json');
    const arr = build(r);
    expect(mergeFaces(r, arr, 0, 0)).toBe(r);
    const adj = (a: number, b: number): boolean => arr.torus.edges.some(x => (x.left === a && x.right === b) || (x.left === b && x.right === a));
    let far: [number, number] | null = null;
    for (const a of arr.torus.faces) for (const b of arr.torus.faces) if (a.id < b.id && !adj(a.id, b.id)) far ??= [a.id, b.id];
    if (far) expect(mergeFaces(r, arr, far[0], far[1])).toBe(r);
    expect(mergeFaces(r, arr, 0, 999)).toBe(r);
  });
});

describe('toggleGuide', () => {
  const u1: Stroke = { ...seg('u1', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])), seq: 1 };
  const base = withStrokes(GREY_CUBE, [u1]);
  const stroke = (r: Recipe) => r.geometry.strokes.find(s => s.id === 'u1')!;

  test('twice returns a recipe deep-equal to the original (the stroke keeps its seq)', () => {
    const a = toggleGuide(base, 'u1');
    expect(stroke(a).guide).toBe(true);
    expect(stroke(a).seq).toBe(1);
    const b = toggleGuide(a, 'u1');
    expect(b).toEqual(base);
    expect('guide' in stroke(b)).toBe(false);
  });

  test('grey cube: toggling a stroke twice does not change what an erasure on a later stroke erased', () => {
    const x: Stroke = { ...seg('X', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])), seq: 1 };
    const y: Stroke = { ...seg('Y', g(0, 0, [0, 1], [1, 2]), g(0, 0, [1, 1], [1, 2])), seq: 2 };
    const r: Recipe = { ...withStrokes(GREY_CUBE, [x, y]), geometry: { ...withStrokes(GREY_CUBE, [x, y]).geometry, erasures: [{ stroke: 'Y', near: [0.25, 0.5], seq: 3 }] } };
    const faces = (q: Recipe): number => build(q).torus.faces.length;
    const twice = toggleGuide(toggleGuide(r, 'X'), 'X');
    expect(twice).toEqual(r);
    expect(faces(twice)).toBe(faces(r));
  });

  test('a skeleton line or unknown stroke is the same recipe; a guide keeps its erasures (the kernel ignores them) and loses its roles (they would be notices)', () => {
    expect(toggleGuide(base, 'sk.v.0.0')).toBe(base);
    expect(toggleGuide(base, 'nope')).toBe(base);
    const geometry: Geometry = { ...base.geometry, erasures: [{ stroke: 'u1', near: [0.5, 0.1], seq: 2 }], roles: [{ at: { stroke: 'u1', near: [0.5, 0.5], seq: 3 }, role: 'inlay' }] };
    const out = toggleGuide({ ...base, geometry }, 'u1');
    expect(out.geometry.erasures).toEqual(geometry.erasures);
    expect(out.geometry.roles).toEqual([]);
    expect(build(out).notices.filter(n => n.includes('u1'))).toEqual([]);
  });
});

describe('rearm', () => {
  test('a merge stays armed only on the face now under the click point', () => {
    const sel = (face?: number) => ({ faces: face === undefined ? [] : [face], edges: [], single: false, face });
    expect(rearm(null, sel(4))).toBeNull();
    expect(rearm(2, sel(4))).toBe(4);
    expect(rearm(2, sel())).toBeNull();
  });
});

describe('scene', () => {
  test('sceneOf emits one edge per torus edge, in id order (the canvas indexes by id)', () => {
    for (const name of ['basketweave.json', 'herringbone.json', 'octagon-dot.json']) {
      const arr = build(startRecipe(name));
      expect(sceneOf(arr).edges.map(e => e.torusEdge)).toEqual(arr.torus.edges.map((_, i) => i));
      expect(arr.torus.edges.map(e => e.id)).toEqual(arr.torus.edges.map((_, i) => i));
    }
  });
});
