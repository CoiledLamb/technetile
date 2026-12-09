import { expect, test } from 'vitest';
import { GeometryError } from '../../src/kernel/errors';
import { findRectPeriod, fromLattice, latticeBasis, rectPeriod, toLattice, validateSkeleton } from '../../src/kernel/lattice';
import type { Rat } from '../../src/kernel/types';
import { hex, sq, tri } from './helpers';

test('square basis', () => expect(latticeBasis(sq(300,300))).toEqual({ a:[300,0], b:[0,300] }));
test('drop shears b', () => expect(latticeBasis({ ...sq(600,300), drop:[1,2] }).b).toEqual([300,300]));
test('triangle basis', () => { const {b} = latticeBasis(tri(100)); expect(b[0]).toBeCloseTo(50); expect(b[1]).toBeCloseTo(86.602540); });
test('hexagon basis (pointy)', () => { const {a,b} = latticeBasis(hex(100)); expect(a[0]).toBeCloseTo(173.205081); expect(b).toEqual([expect.closeTo(86.602540), expect.closeTo(150)]); });
test('rotation 45', () => { const {a} = latticeBasis({ ...sq(300,300), rotationDeg:45 }); expect(a[0]).toBeCloseTo(212.132034); expect(a[1]).toBeCloseTo(212.132034); });
test('fromLattice/toLattice round trip', () => { const s = { ...sq(600,300), drop:[1,2] as Rat }; const p = fromLattice(s, [0.3, 1.7]); expect(toLattice(s, p)).toEqual([expect.closeTo(0.3, 9), expect.closeTo(1.7, 9)]); });
test('rectPeriod square', () => expect(rectPeriod(sq(300,300),[1,1])).toEqual({ wMm: 300, hMm: 300 }));
test('rectPeriod running bond', () => expect(rectPeriod({ ...sq(600,300), drop:[1,2] },[1,1])).toEqual({ wMm: 600, hMm: 600 }));
test('rectPeriod triangle', () => { const r = rectPeriod(tri(100),[1,1]); expect(r.wMm).toBeCloseTo(100); expect(r.hMm).toBeCloseTo(173.205081); });
test('findRectPeriod reports cells and never throws past 64 cells', () => {
  expect(findRectPeriod(sq(300,300),[1,1])).toEqual({ wMm: 300, hMm: 300, cells: 1 });
  const big = findRectPeriod({ ...sq(300,300), drop:[1,2] },[4,3]); // running bond 4×3: 96 cells
  expect(big).toEqual({ wMm: 1200, hMm: 7200, cells: expect.closeTo(96, 9) }); // B = (450, 900): 8B − 3A is vertical
  expect(() => rectPeriod({ ...sq(300,300), drop:[1,2] },[4,3])).toThrow(/period-too-large/);
  // An irrational aspect at 45° (validation rejects it) has no rectangular period at all.
  expect(findRectPeriod({ ...sq(300,217), rotationDeg:45 },[1,1])).toBeNull();
  expect(() => rectPeriod({ ...sq(300,217), rotationDeg:45 },[1,1])).toThrow(/period-too-large/);
});
test('rejects irrational rotated aspect', () => expect(() => validateSkeleton({ ...sq(300,217), rotationDeg:45 },[1,1])).toThrow(/aspect/));
test('rejects drop on triangle', () => expect(() => validateSkeleton({ ...tri(100), drop:[1,2] },[1,1])).toThrow(GeometryError));
test('rejects repeat 7', () => expect(() => validateSkeleton(sq(300,300),[7,1])).toThrow(/repeat/));
test('rejects 45° on hexagon', () => expect(() => validateSkeleton({ ...hex(100), rotationDeg:45 as any },[1,1])).toThrow(GeometryError));
test('rejects non-positive or non-finite size', () => { expect(() => validateSkeleton(sq(0,300),[1,1])).toThrow(/size/); expect(() => validateSkeleton(sq(NaN,300),[1,1])).toThrow(/size/); });
test('rejects unequal triangle edges', () => expect(() => validateSkeleton({ ...tri(100), cellMm:[100,90] },[1,1])).toThrow(/size/));
test('rejects drop 1/5 and intervals outside (0,1)', () => { expect(() => validateSkeleton({ ...sq(300,300), drop:[1,5] },[1,1])).toThrow(/drop/); expect(() => validateSkeleton({ ...sq(300,300), intervals:{ x:[3,2] } },[1,1])).toThrow(/intervals/); });
