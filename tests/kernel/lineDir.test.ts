// A periodic line through any snap (spec §5.2, amended 2026-12-08): { kind: 'line', p, dir } runs
// through p (any snap kind) along the primitive lattice direction dir (in cells). Only the
// direction must be a lattice one for the line to repeat; where it passes is free.

import { expect, test } from 'vitest';
import { resolveStrokes } from '../../src/kernel/instantiate';
import { buildArrangement, validateGeometry, type Geometry, type SnapRef, type Stroke, type Vec2 } from '../../src/kernel/index';
import { arc, g, greyCube, line, withStrokes } from './helpers';

const P = (s: string, f: [number, number], near: Vec2): SnapRef => ({ k: 'p', s, f, near });
const dirLine = (id: string, p: SnapRef, dir: [number, number]): Stroke => ({ id, kind: 'line', p, dir });
const ring = arc('c', g(0, 0, [1, 2], [1, 2]), g(0, 0, [3, 4], [1, 2])); // centre (150,150), r 75
const at45: Vec2 = [150 + 75 * Math.SQRT1_2, 150 + 75 * Math.SQRT1_2];
const seg0 = (geom: Geometry, id: string) => {
  const r = resolveStrokes(geom).resolved.find(x => x.stroke === id)!;
  const c = r.curves[0];
  if (c.kind !== 'seg') throw new Error('not a seg');
  return { a: c.a, b: c.b, closed: r.closed };
};
const close = (p: Vec2, q: Vec2): void => { expect(p[0]).toBeCloseTo(q[0], 9); expect(p[1]).toBeCloseTo(q[1], 9); };

test('through a stroke point, one line period along dir', () => {
  const geom = withStrokes(greyCube(), [ring, dirLine('l', P('c', [1, 8], [0.68, 0.68]), [1, 0])]);
  const s = seg0(geom, 'l');
  expect(s.closed).toBe(true);
  close(s.a, at45);
  close(s.b, [at45[0] + 300, at45[1]]);
  const d = seg0(withStrokes(greyCube(), [ring, dirLine('l', P('c', [1, 8], [0.68, 0.68]), [1, 1])]), 'l');
  close(d.b, [at45[0] + 300, at45[1] + 300]);
});

test('the period follows the repeat: 2×1 needs two cells along x', () => {
  const geom = { ...withStrokes(greyCube(), [ring, dirLine('l', P('c', [1, 8], [0.68, 0.68]), [1, 0])]), repeat: [2, 1] as [number, number] };
  close(seg0(geom, 'l').b, [at45[0] + 600, at45[1]]);
});

test('it cuts the cell like any line: the grey cube splits in two, without notices', () => {
  const a = buildArrangement(withStrokes(greyCube(), [{ ...ring, guide: true }, dirLine('l', P('c', [1, 8], [0.68, 0.68]), [1, 0])]));
  expect(a.notices).toEqual([]);
  expect(a.torus.faces).toHaveLength(2);
});

test('a grid point works too, and the old two-grid-point form still reads', () => {
  const viaDir = buildArrangement(withStrokes(greyCube(), [dirLine('l', g(0, 0, [0, 1], [1, 3]), [1, 0])]));
  const viaQ = buildArrangement(withStrokes(greyCube(), [line('l', g(0, 0, [0, 1], [1, 3]), g(0, 0, [1, 1], [1, 3]))]));
  expect(viaDir.hash).toBe(viaQ.hash);
});

test('a later stroke cannot be named', () => {
  const n = resolveStrokes(withStrokes(greyCube(), [dirLine('l', P('c', [1, 8], [0.68, 0.68]), [1, 0]), ring])).notices;
  expect(n).toContain('stroke l: snap did not resolve');
});

test('validation: exactly one of q and dir; dir is a primitive integer pair within the crossing limit', () => {
  const bad = (s: unknown): Geometry => withStrokes(greyCube(), [ring, s as Stroke]);
  const p = P('c', [1, 8], [0.68, 0.68]);
  expect(() => validateGeometry(bad({ id: 'l', kind: 'line', p, dir: [2, -1] }))).not.toThrow();
  for (const s of [
    { id: 'l', kind: 'line', p, dir: [0, 0] },
    { id: 'l', kind: 'line', p, dir: [2, 2] },
    { id: 'l', kind: 'line', p, dir: [1.5, 1] },
    { id: 'l', kind: 'line', p, dir: [1] },
    { id: 'l', kind: 'line', p, dir: [200, 1] },
    { id: 'l', kind: 'line', p, q: g(0, 0, [1, 1], [0, 1]), dir: [1, 0] },
    { id: 'l', kind: 'line', p },
    { id: 's', kind: 'seg', p, dir: [1, 0] },
  ]) expect(() => validateGeometry(bad(s)), JSON.stringify(s)).toThrow();
});
