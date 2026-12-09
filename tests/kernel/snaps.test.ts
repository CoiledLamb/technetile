import { expect, test } from 'vitest';
import { gridSnapCandidates, resolveGridSnap } from '../../src/kernel/snaps';
import { skeletonStrokes } from '../../src/kernel/skeleton';
import type { Rat } from '../../src/kernel/types';
import { g, hex, sq, tri } from './helpers';

test('square candidates d=2', () => expect(gridSnapCandidates(sq(300,300), 2, [0,0])).toHaveLength(9));
test('square candidates d=4', () => expect(gridSnapCandidates(sq(300,300), 4, [0,0])).toHaveLength(17));
test('triangle candidates d=2', () => expect(gridSnapCandidates(tri(100), 2, [0,0])).toHaveLength(11));
test('hexagon candidates d=2: corners, centre, edge midpoints, and half way out along the 12 spokes', () => {
  const c = gridSnapCandidates(hex(100), 2, [0,0]);
  expect(c).toHaveLength(25);
  const has = (u: [number, number], v: [number, number]) => c.some(r => r.u[0] * u[1] === u[0] * r.u[1] && r.v[0] * v[1] === v[0] * r.v[1]);
  expect(has([1, 6], [1, 6])).toBe(true);   // half way to the corner (1/3, 1/3)
  expect(has([1, 4], [0, 1])).toBe(true);   // half way to the edge midpoint (1/2, 0)
});
test('hexagon candidates d=4: spokes in quarters', () => expect(gridSnapCandidates(hex(100), 4, [0,0])).toHaveLength(7 + 18 + 36));
test('square candidates d=5 and d=6: fifths and sixths along every edge', () => {
  const c5 = gridSnapCandidates(sq(300,300), 5, [0,0]), c6 = gridSnapCandidates(sq(300,300), 6, [0,0]);
  expect(c5).toHaveLength(4 + 1 + 4 * 4);
  expect(c6).toHaveLength(4 + 1 + 4 * 5);
  expect(c5.some(r => r.u[0] * 5 === 2 * r.u[1] && r.v[0] === 0)).toBe(true); // (2/5, 0)
});
test('density 3 works and candidates are in the given cell', () => {
  const c = gridSnapCandidates(sq(300,300), 3, [2,1]);
  expect(c).toHaveLength(4 + 1 + 4 * 2);
  expect(c.every(r => r.i === 2 && r.j === 1)).toBe(true);
});
test('hex top vertex', () => { const p = resolveGridSnap(hex(100), g(0,0,[-1,3],[2,3]) as any); expect(p[0]).toBeCloseTo(0); expect(p[1]).toBeCloseTo(100); });
test('running-bond vertical joint is vertical', () => {
  const s = { ...sq(600,300), drop:[1,2] as Rat }; const v = skeletonStrokes(s,[1,1]).find(k => k.id === 'sk.v.0.0')!;
  const [p,q] = [resolveGridSnap(s, (v as any).p), resolveGridSnap(s, (v as any).q)]; expect(p[0]).toBeCloseTo(q[0]); expect(q[1]-p[1]).toBeCloseTo(300);
});
test('stroke counts', () => {
  expect(skeletonStrokes(sq(300,300),[2,2])).toHaveLength(8);
  expect(skeletonStrokes(tri(100),[1,1])).toHaveLength(3);
  expect(skeletonStrokes(hex(100),[1,1])).toHaveLength(3);
  expect(skeletonStrokes({ ...sq(450,450), intervals:{ x:[2,3], y:[2,3] } },[1,1])).toHaveLength(4);
});
test('stroke ids ordered by cell then family', () => {
  expect(skeletonStrokes(sq(300,300),[2,1]).map(k => k.id)).toEqual(['sk.h.0.0','sk.v.0.0','sk.h.1.0','sk.v.1.0']);
});
