/// <reference types="vite/client" />
// Starter recipes are data: every file in starters/geometry/ is built here and held to its row in
// `expectations`. A starter file without a row (or a row without a file) fails, so a new starter
// must declare its contract, but needs no code.

import { describe, expect, test } from 'vitest';
import { buildArrangement, isSliver } from '../../src/kernel/index';
import type { Geometry } from '../../src/kernel/index';

interface Starter { name: string; geometry: Geometry }

interface Row {
  /** Every face's area (mm²), any order; also fixes the face count. */
  areas: number[];
  /** Number of distinct face classes. */
  classes: number;
  rotationOrder?: number;
  /** minAngleDeg per face, paired with `areas` sorted ascending. */
  minAngles?: number[];
  /** The starter is expected to carry a sliver warning (some face isSliver); otherwise none may. */
  sliver?: boolean;
  /** The starter deliberately keeps dangling edges (lines ending inside a face); otherwise none may. */
  dangling?: boolean;
}

const AREA_TOL = 0.01; // mm²
const ANGLE_TOL = 1e-6; // degrees
const RUNS = 20;
const MEDIAN_BUDGET_MS = 30;

const tri = (s: number): number => (Math.sqrt(3) / 4) * s * s;

const expectations: Record<string, Row> = {
  'stack-bond': { areas: [90000], classes: 1, rotationOrder: 4 },
  'running-bond': { areas: [180000], classes: 1, rotationOrder: 2 },
  'herringbone': { areas: Array(8).fill(20000), classes: 1 },
  'basketweave': { areas: Array(8).fill(20000), classes: 1, rotationOrder: 4 },
  'hexagon': { areas: [25980.762], classes: 1, rotationOrder: 6 },
  'triangle': { areas: [17320.508, 17320.508], classes: 1, rotationOrder: 6 },
  'octagon-dot': { areas: [15441.559, 74558.441], classes: 2, minAngles: [90, 135] },
  'trihex': { areas: [tri(100), tri(100), 6 * tri(100)], classes: 2, rotationOrder: 6 }, // 6:1:1 of the 2×2 period (8 triangles)
  'fish-scale': { areas: [20000], classes: 1, sliver: true }, // 0° cusps where neighbouring scales meet
  'modular': { areas: [90000, 45000, 45000, 22500], classes: 3 },
  'centre-triangle': { areas: [90000, 45000, 45000], classes: 2 },
};

const modules = import.meta.glob<Starter>('../../starters/geometry/*.json', { eager: true, import: 'default' });
const starters: [string, Starter][] = Object.entries(modules)
  .map(([path, s]): [string, Starter] => [path.replace(/^.*\//, '').replace(/\.json$/, ''), s])
  .sort(([a], [b]) => a.localeCompare(b));

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

test('every starter file has an expectation row, and every row a file', () => {
  expect(starters.map(([k]) => k)).toEqual(Object.keys(expectations).sort((a, b) => a.localeCompare(b)));
});

describe.each(starters)('starter %s', (key, starter) => {
  const row = expectations[key];

  test('declares a name and a geometry', () => {
    expect(row, `no expectation row for ${key}`).toBeDefined();
    expect(typeof starter.name).toBe('string');
    expect(starter.name.length).toBeGreaterThan(0);
    expect(starter.geometry).toBeTypeOf('object');
  });

  test('builds to its row, with no notices', () => {
    expect(row, `no expectation row for ${key}`).toBeDefined();
    const a = buildArrangement(starter.geometry);
    expect(a.notices).toEqual([]);

    const faces = a.torus.faces.map(f => ({ f })).sort((p, q) => p.f.areaMm2 - q.f.areaMm2);
    expect(faces.length).toBe(row.areas.length);
    const want = [...row.areas].sort((p, q) => p - q);
    faces.forEach(({ f }, i) => expect(Math.abs(f.areaMm2 - want[i]), `face ${i}: ${f.areaMm2} vs ${want[i]}`).toBeLessThanOrEqual(AREA_TOL));

    expect(a.classified.faceClass).toHaveLength(a.torus.faces.length);
    expect(new Set(a.classified.faceClass).size).toBe(row.classes);
    if (row.rotationOrder !== undefined) expect(a.classified.rotationOrder).toBe(row.rotationOrder);
    if (row.minAngles !== undefined) {
      expect(row.minAngles).toHaveLength(faces.length);
      faces.forEach(({ f }, i) => expect(Math.abs(f.minAngleDeg - row.minAngles![i]), `face ${i} minAngle ${f.minAngleDeg}`).toBeLessThanOrEqual(ANGLE_TOL));
    }
    if (row.sliver) expect(a.torus.faces.some(isSliver)).toBe(true);
    else expect(a.torus.faces.filter(isSliver)).toEqual([]);
    // A half-erased joint leaves a stub that changes no area or class; catch it here.
    if (!row.dangling) expect(a.torus.edges.filter(e => e.dangling).map(e => e.strokes)).toEqual([]);
  });

  test(`median of ${RUNS} builds is under ${MEDIAN_BUDGET_MS} ms`, () => {
    buildArrangement(starter.geometry); // warm-up
    const ms: number[] = [];
    for (let k = 0; k < RUNS; k++) {
      const t0 = performance.now();
      buildArrangement(starter.geometry);
      ms.push(performance.now() - t0);
    }
    expect(median(ms)).toBeLessThan(MEDIAN_BUDGET_MS);
  });
});
