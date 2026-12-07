/// <reference types="vite/client" />
// Spec §12.6: minWidthMm = min(2 × inradius, narrowest neck). A neck is a double-normal chord of
// the face between two exact boundary curves, inside the face, with both ends off the vertices.

import { expect, test } from 'vitest';
import { buildArrangement, isSliver, SLIVER_MIN_ANGLE_DEG, SLIVER_MIN_WIDTH_MM } from '../../src/kernel/index';
import type { Curve } from '../../src/kernel/curves';
import { shortestNeck, type Bound } from '../../src/kernel/neck';
import type { Geometry } from '../../src/kernel/types';
import oldWidths from './fixtures/starter-widths-pre-neck.json';
import { arc, circleInTile, g, greyCube, oblong, poured, T, withStrokes } from './helpers';

const discs = (r: number): Geometry => ({ ...circleInTile(r), erasures: poured().erasures });

test('a narrow bridge between discs is a neck', () => {
  // r = 145 on a 300 mm cell: neighbouring circles are 10 mm apart along the line of centres.
  const f = T(discs(145)).faces.find(x => x.wraps.length === 2)!;
  expect(Math.abs(f.minWidthMm - 10)).toBeLessThanOrEqual(0.01);
  expect(isSliver(f)).toBe(true);
});

test('a wide bridge is not', () => {
  const f = T(discs(75)).faces.find(x => x.wraps.length === 2)!;
  expect(Math.abs(f.minWidthMm - 150)).toBeLessThanOrEqual(0.01);
  expect(isSliver(f)).toBe(false);
});

test("a strip's width is its neck", () => {
  const t = T(oblong(300, 100));
  expect(t.faces).toHaveLength(1);
  expect(Math.abs(t.faces[0].minWidthMm - 100)).toBeLessThanOrEqual(1e-6);
});

test('corners never make a neck', () => {
  // 2 × 2 squares of 300 with the joints between cells (0,0)–(1,0) and (0,0)–(0,1) erased: an L of
  // three cells with 300 mm arms. Its widest disc (≈ 351 mm, wedged against the reflex corner) is
  // wider than the arms; distances to the corners are not double normals.
  const t = T({ ...greyCube(), repeat: [2, 2], erasures: [{ stroke: 'sk.v.1.0', near: [1, 0.5] }, { stroke: 'sk.h.0.1', near: [0.5, 1] }] });
  const L = t.faces.find(f => Math.abs(f.areaMm2 - 270000) < 1e-6)!;
  expect(L).toBeDefined();
  expect(Math.abs(L.minWidthMm - 300)).toBeLessThanOrEqual(1e-6);
});

test('tangent circles do not produce a zero neck', () => {
  // r = 75 circles centred (75,150) and (225,150), tangent at (150,150) and to the joints at
  // (0,150) ≡ (300,150): the chain of discs splits the rest of the cell into an upper and a lower face.
  const geom = withStrokes(greyCube(), [arc('c1', g(0, 0, [1, 4], [1, 2]), g(0, 0, [1, 2], [1, 2])), arc('c2', g(0, 0, [3, 4], [1, 2]), g(0, 0, [1, 2], [1, 2]))]);
  const rest = T(geom).faces.filter(f => Math.abs(f.areaMm2 - Math.PI * 75 * 75) > 1e-6);
  expect(rest).toHaveLength(2);
  for (const f of rest) {
    expect(f.minWidthMm).toBeGreaterThan(1);
    expect(f.minAngleDeg).toBeLessThan(SLIVER_MIN_ANGLE_DEG); // the 0° cusp is the angle guard's
  }
});

const modules = import.meta.glob<{ geometry: Geometry }>('../../starters/geometry/*.json', { eager: true, import: 'default' });
const starters = Object.entries(modules).map(([p, s]): [string, Geometry] => [p.replace(/^.*\//, '').replace(/\.json$/, ''), s.geometry]);

test('starter widths only ever drop', () => {
  // Fixture: per-starter minWidthMm (by face id) captured before necks were measured.
  const before = oldWidths as Record<string, number[]>;
  expect(starters.map(([k]) => k).sort()).toEqual(Object.keys(before).sort());
  for (const [key, geom] of starters) {
    const faces = buildArrangement(geom).torus.faces;
    expect(faces.map(f => f.minWidthMm).length, key).toBe(before[key].length);
    faces.forEach((f, i) => {
      expect(f.minWidthMm, `${key} face ${i}`).toBeLessThanOrEqual(before[key][i]);
      // The sliver verdict does not change for any starter face.
      const was = f.minAngleDeg < SLIVER_MIN_ANGLE_DEG || before[key][i] < SLIVER_MIN_WIDTH_MM;
      expect(isSliver(f), `${key} face ${i}`).toBe(was);
    });
  }
});

test('a band of parallel chords is a neck if any one of them is free', () => {
  // Floor y = 0 and ceiling y = 10 over x ∈ [0, 100], the face between them (on each one's left).
  const floor: Bound = { c: { kind: 'seg', a: [0, 0], b: [100, 0] }, rev: false, realStart: true, realEnd: true };
  const ceiling: Bound = { c: { kind: 'seg', a: [0, 10], b: [100, 10] }, rev: true, realStart: true, realEnd: true };
  const neck = (obstacles: Curve[]) => shortestNeck([floor, ceiling], [floor, ceiling], [floor.c, ceiling.c, ...obstacles], 1e-6, 1000);
  expect(neck([])).toBe(10);
  expect(neck([{ kind: 'seg', a: [50, -5], b: [50, 15] }])).toBe(10); // the middle chord is blocked, its neighbours are not
  expect(neck([{ kind: 'seg', a: [-5, 5], b: [105, 5] }])).toBe(1000); // every chord crosses it
  expect(neck([{ kind: 'arc', c: [50, 5], r: 60, t0: 0, t1: 2 * Math.PI }])).toBe(10); // the circle passes outside the band
  expect(neck([{ kind: 'arc', c: [50, -45], r: 52, t0: 0, t1: Math.PI }])).toBe(10); // its cap blocks only x ∈ [24, 76]
  expect(neck([{ kind: 'arc', c: [50, -1000], r: 1005, t0: Math.PI / 4, t1: (3 * Math.PI) / 4 }])).toBe(1000); // crosses every chord
});
