// What later plans can do with the public surface alone: this file imports nothing from the kernel
// but src/kernel/index.ts, and builds its recipes inline (final-review I5).

import { expect, test } from 'vitest';
import { buildArrangement, locateFace, type Arrangement, type Domain, type Geometry, type Vec2 } from '../../src/kernel/index';

const square: Geometry['skeleton'] = { lattice: 'square', cellMm: [300, 300], rotationDeg: 0, drop: [0, 1] };
const recipes: [string, Geometry][] = [
  ['grey cube', { skeleton: square, repeat: [1, 1], strokes: [], erasures: [], roles: [] }],
  ['circle in tile', {
    skeleton: square, repeat: [1, 1], erasures: [], roles: [],
    strokes: [{ id: 'c', kind: 'arc', c: { k: 'g', i: 0, j: 0, u: [1, 2], v: [1, 2] }, r: { k: 'g', i: 0, j: 0, u: [3, 4], v: [1, 2] } }],
  }],
  ['running bond 2×2 with a diagonal', {
    skeleton: { ...square, cellMm: [600, 300], drop: [1, 2] }, repeat: [2, 2], erasures: [], roles: [],
    strokes: [{ id: 'd', kind: 'seg', p: { k: 'g', i: 0, j: 0, u: [0, 1], v: [0, 1] }, q: { k: 'g', i: 0, j: 0, u: [1, 1], v: [1, 1] } }],
  }],
  ['hexagon 30°', { skeleton: { lattice: 'hexagon', cellMm: [100, 100], rotationDeg: 30, drop: [0, 1] }, repeat: [1, 1], strokes: [], erasures: [], roles: [] }],
];

test.each(recipes)('locateFace(arrangement, p) finds every face from its interior point, in any period copy: %s', (_, geom) => {
  const a = buildArrangement(geom);
  const { A, B } = a.period;
  const domain: Domain = a.domain;
  expect(domain.A).toEqual(A);
  expect(domain.tolMm).toBeGreaterThan(0);
  for (const f of a.torus.faces) {
    for (const [m, n] of [[0, 0], [1, 0], [0, -1], [-3, 2]]) {
      const p: Vec2 = [f.interiorPoint[0] + m * A[0] + n * B[0], f.interiorPoint[1] + m * A[1] + n * B[1]];
      expect(locateFace(a, p)).toBe(f.id);
    }
  }
});

test('locateFace works on an arrangement that crossed the worker boundary', () => {
  const a = buildArrangement(recipes[1][1]);
  for (const copy of [structuredClone(a), JSON.parse(JSON.stringify(a)) as Arrangement]) {
    expect(copy).toEqual(a);
    for (const f of a.torus.faces) expect(locateFace(copy, f.interiorPoint)).toBe(f.id);
  }
});

test('a point on a real edge locates to −1 or to a face it touches', () => {
  const a = buildArrangement(recipes[0][1]); // grey cube: the joints run along x = 0 and y = 0
  expect([-1, 0]).toContain(locateFace(a, [0, 150]));
  expect(locateFace(a, [150, 150])).toBe(0);
});
