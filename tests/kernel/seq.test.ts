/// <reference types="vite/client" />
// Spec §12.4: an erasure stays erased. Each erasure carries the edit stamp (`seq`) it was made at
// and cuts its span only against strokes stamped before it; recipes without `seq` keep today's
// behaviour (an unstamped erasure comes after every stroke).

import { describe, expect, test } from 'vitest';
import { buildArrangement, GeometryError, normalizeSeq } from '../../src/kernel/index';
import type { Arrangement, Geometry, Stroke } from '../../src/kernel/index';
import { g, greyCube, withStrokes } from './helpers';

interface Starter { name: string; geometry: Geometry }
const starters = Object.entries(import.meta.glob<Starter>('../../starters/geometry/*.json', { eager: true, import: 'default' }))
  .map(([path, s]): [string, Geometry] => [path.replace(/^.*\//, '').replace(/\.json$/, ''), s.geometry]);

/**
 * Square 300 planks: sk.v.0.0 erased near (0, 75 mm). x1 runs at y = 150 from x = 225 to 375, so it
 * crosses the joint's translate x = 300 in the middle of its length.
 */
function planksCrossed(strokeSeq?: number, erasureSeq?: number): Geometry {
  const x1: Stroke = { id: 'x1', kind: 'seg', p: g(0, 0, [3, 4], [1, 2]), q: g(1, 0, [1, 4], [1, 2]), ...(strokeSeq === undefined ? {} : { seq: strokeSeq }) };
  return {
    ...withStrokes(greyCube(), [x1]),
    erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.25], ...(erasureSeq === undefined ? {} : { seq: erasureSeq }) }],
  };
}

const lengthOf = (arr: Arrangement, stroke: string): number => arr.torus.edges.filter(e => e.strokes.includes(stroke)).reduce((s, e) => s + e.lengthMm, 0);
const edgesOf = (arr: Arrangement, stroke: string): number[] => arr.torus.edges.filter(e => e.strokes.includes(stroke)).map(e => e.lengthMm);

describe('erasure seq', () => {
  test('an erasure ignores strokes drawn after it', () => {
    const arr = buildArrangement(planksCrossed(2, 1));
    expect(lengthOf(arr, 'sk.v.0.0')).toBe(0);
    const x1 = edgesOf(arr, 'x1');
    expect(x1.some(l => Math.abs(l - 150) <= 1e-6)).toBe(true);
    expect(arr.notices).toEqual([]);
  });

  test('an erasure without seq still cuts against every stroke', () => {
    const arr = buildArrangement(planksCrossed());
    expect(lengthOf(arr, 'sk.v.0.0')).toBeCloseTo(150, 6);
  });

  test('a stroke with seq lower than the erasure still splits its span', () => {
    const arr = buildArrangement(planksCrossed(0, 1));
    expect(lengthOf(arr, 'sk.v.0.0')).toBeCloseTo(150, 6);
    expect(edgesOf(arr, 'x1').sort((a, b) => a - b)).toEqual([expect.closeTo(75, 6), expect.closeTo(75, 6)]);
  });
});

describe('normalizeSeq', () => {
  const cases: [string, Geometry][] = [
    ...starters,
    ['seq later stroke', planksCrossed(2, 1)],
    ['no seq', planksCrossed()],
    ['seq earlier stroke', planksCrossed(0, 1)],
  ];

  test.each(cases)('normalizeSeq is idempotent and does not change the hash: %s', (_, geom) => {
    const before = JSON.stringify(geom);
    const n = normalizeSeq(geom);
    expect(JSON.stringify(geom)).toBe(before); // input untouched
    expect(normalizeSeq(n)).toEqual(n);
    const a = buildArrangement(geom), b = buildArrangement(n);
    expect(b.hash).toBe(a.hash);
    expect(b.torus).toEqual(a.torus);
    expect(b.notices).toEqual(a.notices);
  });

  test('strokes default to 0, erasures to 1 + the largest seq and up, roles after them', () => {
    const geom: Geometry = {
      ...withStrokes(greyCube(), [
        { id: 'a', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 2], [1, 2]), seq: 4 },
        { id: 'b', kind: 'seg', p: g(0, 0, [1, 2], [0, 1]), q: g(0, 0, [1, 2], [1, 2]) },
      ]),
      erasures: [{ stroke: 'sk.h.0.0', near: [0.25, 0] }, { stroke: 'sk.h.0.0', near: [0.75, 0], seq: 2 }],
      roles: [{ at: { stroke: 'a', near: [0.25, 0.5] }, role: 'groove' }],
    };
    const n = normalizeSeq(geom);
    expect(n.strokes.map(s => s.seq)).toEqual([4, 0]);
    expect(n.erasures.map(e => e.seq)).toEqual([5, 2]);
    expect(n.roles.map(r => r.at.seq)).toEqual([6]);
    expect(normalizeSeq(greyCube()).erasures).toEqual([]);
    expect(normalizeSeq({ ...greyCube(), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] }).erasures[0].seq).toBe(1);
  });

  test('unstamped erasures and roles come after every seq in the recipe, not just strokes', () => {
    const geom: Geometry = {
      ...withStrokes(greyCube(), [{ id: 'a', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 2], [1, 2]), seq: 4 }]),
      erasures: [{ stroke: 'sk.h.0.0', near: [0.75, 0], seq: 9 }, { stroke: 'sk.h.0.0', near: [0.25, 0] }],
      roles: [{ at: { stroke: 'a', near: [0.25, 0.5], seq: 11 }, role: 'groove' }, { at: { stroke: 'a', near: [0.25, 0.5] }, role: 'inlay' }],
    };
    const n = normalizeSeq(geom);
    expect(n.erasures.map(e => e.seq)).toEqual([9, 12]);
    expect(n.roles.map(r => r.at.seq)).toEqual([11, 13]);
    expect(normalizeSeq(n)).toEqual(n);
    expect(buildArrangement(n).hash).toBe(buildArrangement(geom).hash);
  });
  test('each unstamped erasure gets its own seq, in recipe order; unstamped roles come after them all', () => {
    const geom: Geometry = {
      ...withStrokes(greyCube(), [{ id: 'a', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 2], [1, 2]), seq: 3 }]),
      erasures: [
        { stroke: 'sk.h.0.0', near: [0.25, 0] }, { stroke: 'sk.h.0.0', near: [0.75, 0], seq: 4 },
        { stroke: 'sk.v.0.0', near: [0, 0.25] }, { stroke: 'sk.v.0.0', near: [0, 0.75] },
      ],
      roles: [{ at: { stroke: 'a', near: [0.25, 0.5] }, role: 'groove' }, { at: { stroke: 'a', near: [0.25, 0.5], seq: 2 }, role: 'inlay' }],
    };
    const n = normalizeSeq(geom);
    expect(n.erasures.map(e => e.seq)).toEqual([5, 4, 6, 7]);
    expect(n.roles.map(r => r.at.seq)).toEqual([8, 2]);
    expect(normalizeSeq(n)).toEqual(n);
  });
});

describe('seq validation', () => {
  const bad: unknown[] = [-1, 1.5, NaN, '2', Infinity, 2 ** 53];
  const stroke = (seq: unknown): Geometry => withStrokes(greyCube(), [{ id: 's', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 2], [1, 2]), seq } as unknown as Stroke]);
  const erasure = (seq: unknown): Geometry => ({ ...greyCube(), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5], seq } as Geometry['erasures'][number]] });
  const role = (seq: unknown): Geometry => ({ ...greyCube(), roles: [{ at: { stroke: 'sk.v.0.0', near: [0, 0.5], seq } as Geometry['erasures'][number], role: 'groove' }] });

  test.each(bad.flatMap(v => [['stroke', v], ['erasure', v], ['role', v]] as [string, unknown][]))('seq must be a non-negative safe integer: %s seq %s', (where, v) => {
    const geom = where === 'stroke' ? stroke(v) : where === 'erasure' ? erasure(v) : role(v);
    let err: unknown;
    try { buildArrangement(geom); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(GeometryError);
    expect((err as GeometryError).code).toBe('recipe-invalid');
  });

  test('valid seq values are accepted', () => {
    for (const v of [0, 1, 7, Number.MAX_SAFE_INTEGER]) {
      expect(() => buildArrangement(stroke(v))).not.toThrow();
      expect(() => buildArrangement(erasure(v))).not.toThrow();
      expect(() => buildArrangement(role(v))).not.toThrow();
    }
  });
});
