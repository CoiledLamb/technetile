// Direction lines in the editor: a periodic line through any snap along a lattice direction keeps
// working through repeat changes and per-stroke symmetry.

import { expect, test } from 'vitest';
import type { Built } from '../../src/editor/kernelClient';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { setRepeat } from '../../src/editor/skeletonEdits';
import { replicate } from '../../src/editor/symmetry';
import { buildArrangement, intersectionSnapCandidates, validateGeometry, type Geometry, type SnapRef, type Stroke, type Vec2 } from '../../src/kernel';
import { arc, g } from '../kernel/helpers';

function builtOf(geometry: Geometry): Built {
  const arrangement = buildArrangement(geometry);
  const { O, A, B } = arrangement.domain;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]], ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  const snaps = intersectionSnapCandidates(geometry, [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]);
  const cellSymmetries = buildArrangement({ skeleton: geometry.skeleton, repeat: [1, 1], strokes: [], erasures: [], roles: [] }).classified.symmetries;
  return { geometry, arrangement, snaps, cellSymmetries, ms: 0 };
}
const P = (s: string, f: [number, number], near: Vec2): SnapRef => ({ k: 'p', s, f, near });
const recipe = (strokes: Stroke[]): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, strokes } });
const ring: Stroke = { ...arc('u1', g(0, 0, [1, 2], [1, 2]), g(0, 0, [3, 4], [1, 2])), seq: 1 }; // centre (150,150), r 75
const across: Stroke = { id: 'u2', kind: 'line', p: P('u1', [1, 8], [0.5 + 0.25 * Math.SQRT1_2, 0.5 + 0.25 * Math.SQRT1_2]), dir: [1, 0], seq: 2 }; // y ≈ 203 through the 45° point (near is the point, as a click stores it)

test('repeat grow keeps every copy on its own point, and shrinking back gives the original build', () => {
  const r = recipe([ring, across]);
  const base = buildArrangement(r.geometry);
  expect(base.notices).toEqual([]);
  for (const [n, m] of [[2, 1], [1, 2], [2, 2]] as const) {
    const grown = setRepeat(r, n, m, builtOf(r.geometry));
    if ('error' in grown) throw new Error(grown.error);
    const a = buildArrangement(grown.recipe.geometry);
    expect(a.notices).toEqual([]);
    expect(a.torus.faces.length, `${n}×${m}`).toBe(n * m * base.torus.faces.length);
    const back = setRepeat(grown.recipe, 1, 1);
    if ('error' in back) throw new Error(back.error);
    expect(buildArrangement(back.recipe.geometry)).toEqual(base);
  }
});

test('full symmetry: the D4 images run through the other 45° points, across and up', () => {
  const r = recipe([ring]);
  const out = replicate(r, builtOf(r.geometry), across, 'full');
  expect(out.skipped).toBe(0);
  expect(out.strokes).toHaveLength(4);
  for (const s of out.strokes) {
    if (s.kind !== 'line' || !('dir' in s)) throw new Error('direction line expected');
    expect(s.p.k).toBe('p');
  }
  expect(out.strokes.map(s => JSON.stringify((s as { dir: number[] }).dir)).sort()).toEqual(['[0,1]', '[0,1]', '[1,0]', '[1,0]']);
  const geom = { ...r.geometry, strokes: [ring, ...out.strokes] };
  validateGeometry(geom);
  expect(buildArrangement(geom).notices).toEqual([]);
});

const at = (strokes: Stroke[], repeat: [number, number]): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, repeat, strokes } });
const shrunk = (r: Recipe, n: number, m: number): Recipe => { const out = setRepeat(r, n, m); if ('error' in out) throw new Error(out.error); return out.recipe; };
const grown = (r: Recipe, n: number, m: number): Recipe => { const out = setRepeat(r, n, m, builtOf(r.geometry)); if ('error' in out) throw new Error(out.error); return out.recipe; };

test('shrink keeps a line that crosses the kept cells, wherever its anchor lies', () => {
  const p = g(1, 0, [1, 4], [1, 2]); // in cell 1, which a 1×1 shrink removes
  for (const s of [
    { id: 'u1', kind: 'line', p, dir: [1, 0], seq: 1 },
    { id: 'u1', kind: 'line', p, q: g(1, 0, [3, 4], [1, 2]), seq: 1 },
  ] as Stroke[]) {
    const small = shrunk(at([s], [2, 1]), 1, 1);
    expect(small.geometry.strokes, JSON.stringify(s)).toHaveLength(1);
    expect(buildArrangement(small.geometry).torus.faces).toHaveLength(2);
  }
});

test('shrink leaves one stroke per line: copies that coincide along the line are one', () => {
  const diag: Stroke = { id: 'u2', kind: 'line', p: P('u1', [1, 8], [0.5 + 0.25 * Math.SQRT1_2, 0.5 + 0.25 * Math.SQRT1_2]), dir: [1, 1], seq: 2 };
  const r = recipe([ring, diag]);
  const viaBig = shrunk(grown(r, 2, 2), 2, 1);
  const direct = grown(r, 2, 1);
  const lines = (x: Recipe) => x.geometry.strokes.filter(s => s.kind === 'line');
  expect(lines(viaBig)).toHaveLength(lines(direct).length);
  expect(buildArrangement(viaBig.geometry).hash).toBe(buildArrangement(direct.geometry).hash);
});

test('validation: dir belongs to lines only', () => {
  const s = { id: 's', kind: 'seg', p: g(0, 0, [0, 1], [0, 1]), q: g(0, 0, [1, 1], [1, 1]), dir: [1, 0] };
  expect(() => validateGeometry({ ...GREY_CUBE.geometry, strokes: [s] })).toThrow();
});
