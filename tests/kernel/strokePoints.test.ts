// Stroke-point snaps (spec §5.2, amended 2026-12-08): { k: 'p', s, f, near } is the point a
// fraction f along stroke s (a segment from p to q, an arc from `from` to `to` counter-clockwise, a
// full circle counter-clockwise from the skeleton's own x axis), in the period translate nearest
// `near`. Periodic lines have none.

import { expect, test } from 'vitest';
import { resolveStrokes } from '../../src/kernel/instantiate';
import { intersectionSnapCandidates, validateGeometry, type Curve, type Geometry, type SnapRef, type Vec2 } from '../../src/kernel/index';
import { arc, g, greyCube, line, seg, withStrokes } from './helpers';

const P = (s: string, f: [number, number], near: Vec2): SnapRef => ({ k: 'p', s, f, near });
const curve = (geom: Geometry, id: string): Curve => resolveStrokes(geom).resolved.find(r => r.stroke === id)!.curves[0];
const start = (geom: Geometry, id: string): Vec2 => { const c = curve(geom, id); if (c.kind !== 'seg') throw new Error('not a seg'); return c.a; };
const close = (p: Vec2, q: Vec2): void => { expect(p[0]).toBeCloseTo(q[0], 9); expect(p[1]).toBeCloseTo(q[1], 9); };

const diag = seg('a', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 1])); // (0,0) → (300,300)
const ring = arc('c', g(0, 0, [1, 2], [1, 2]), g(0, 0, [1, 1], [1, 2])); // centre (150,150), r 150
const to = g(0, 0, [1, 1], [0, 1]);

test('half way along a segment', () => {
  const geom = withStrokes(greyCube(), [diag, seg('b', P('a', [1, 2], [0.5, 0.5]), to)]);
  close(start(geom, 'b'), [150, 150]);
});

test('a circle: from the skeleton x axis, counter-clockwise', () => {
  const geom = withStrokes(greyCube(), [ring, seg('b', P('c', [1, 4], [0.5, 1]), to), seg('d', P('c', [1, 8], [0.85, 0.85]), to)]);
  close(start(geom, 'b'), [150, 300]);
  close(start(geom, 'd'), [150 + 150 * Math.SQRT1_2, 150 + 150 * Math.SQRT1_2]);
});

test('a rotated skeleton turns the circle points with it', () => {
  const base = { ...greyCube(), skeleton: { ...greyCube().skeleton, rotationDeg: 45 as const } };
  const geom = withStrokes(base, [ring, seg('b', P('c', [0, 1], [1, 0.5]), to)]);
  const c = curve(geom, 'c');
  if (c.kind !== 'arc') throw new Error('not an arc');
  close(start(geom, 'b'), [c.c[0] + c.r * Math.SQRT1_2, c.c[1] + c.r * Math.SQRT1_2]);
});

test('half way along an arc, from its start counter-clockwise', () => {
  const quarter = { ...arc('q', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 2], [0, 1])), from: g(0, 0, [1, 2], [0, 1]), to: g(0, 0, [0, 1], [1, 2]) };
  const geom = withStrokes(greyCube(), [quarter, seg('b', P('q', [1, 2], [0.35, 0.35]), to)]);
  close(start(geom, 'b'), [150 * Math.SQRT1_2, 150 * Math.SQRT1_2]);
});

test('the period translate nearest `near` is the one used', () => {
  const geom = withStrokes(greyCube(), [diag, seg('b', P('a', [1, 2], [1.5, 0.5]), g(1, 0, [1, 1], [0, 1]))]);
  close(start(geom, 'b'), [450, 150]);
});

test('a periodic line has no stroke points, and a later stroke cannot be named', () => {
  const l = line('l', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 1]));
  const n1 = resolveStrokes(withStrokes(greyCube(), [l, seg('b', P('l', [1, 2], [0.5, 0.5]), to)])).notices;
  expect(n1).toContain('stroke b: snap did not resolve');
  const n2 = resolveStrokes(withStrokes(greyCube(), [seg('b', P('a', [1, 2], [0.5, 0.5]), to), diag])).notices;
  expect(n2).toContain('stroke b: snap did not resolve');
});

test('it survives erasing the span it lies on (snaps reference strokes, not edges)', () => {
  const geom = { ...withStrokes(greyCube(), [diag, seg('b', P('a', [1, 2], [0.5, 0.5]), to)]), erasures: [{ stroke: 'a', near: [0.25, 0.25] as Vec2 }] };
  close(start(geom, 'b'), [150, 150]);
});

test('validation: s names a stroke id, f is a fraction in [0, 1], near is a lattice point', () => {
  const bad = (ref: unknown): Geometry => withStrokes(greyCube(), [diag, seg('b', ref as SnapRef, to)]);
  expect(() => validateGeometry(bad(P('a', [1, 2], [0.5, 0.5])))).not.toThrow();
  for (const ref of [P('a', [3, 2], [0.5, 0.5]), P('a', [-1, 2], [0.5, 0.5]), P('a', [1, 0], [0.5, 0.5]), { k: 'p', f: [1, 2], near: [0, 0] }, { k: 'p', s: 'a', f: [1, 2] }]) {
    expect(() => validateGeometry(bad(ref))).toThrow();
  }
});

test('candidates: segment and arc midpoints, circle points every 45°, none on skeleton strokes or lines; a crossing keeps a shared point', () => {
  const e = seg('e', g(0, 0, [0, 1], [1, 6]), g(0, 0, [1, 2], [1, 6])); // (0,50) → (150,50)
  const small = arc('c', g(0, 0, [1, 2], [1, 2]), g(0, 0, [3, 4], [1, 2])); // centre (150,150), r 75
  const l = line('l', g(0, 0, [0, 1], [1, 2]), g(0, 0, [1, 1], [1, 2])); // y = 150: meets the circle at its f 0 and ½ points
  const pts = intersectionSnapCandidates(withStrokes(greyCube(), [e, small, l]), [[-1, -1], [301, 301]]);
  const ps = pts.filter(s => s.ref.k === 'p');
  const at = (q: Vec2) => (s: { p: Vec2 }) => Math.hypot(s.p[0] - q[0], s.p[1] - q[1]) < 1e-6;
  expect(ps.every(s => ['e', 'c'].includes((s.ref as Extract<SnapRef, { k: 'p' }>).s))).toBe(true);
  expect(ps.some(at([75, 50]))).toBe(true);   // e's midpoint
  expect(ps.some(at([150, 225]))).toBe(true); // the circle's top
  expect(ps.some(at([150, 75]))).toBe(true);  // its bottom
  expect(ps.some(at([150 + 75 * Math.SQRT1_2, 150 + 75 * Math.SQRT1_2]))).toBe(true); // and every 45° on a square lattice
  expect(ps.some(at([225, 150]))).toBe(false); // f 0 is a crossing with l: the x-snap keeps it
  expect(pts.some(s => s.ref.k === 'x' && at([225, 150])(s))).toBe(true);
  expect(ps.some(at([150, 0])) || ps.some(at([0, 150]))).toBe(false); // nothing from skeleton strokes or the line
});

test('triangle and hexagon lattices: circle points every 30°', () => {
  const base: Geometry = { ...greyCube(), skeleton: { lattice: 'hexagon', cellMm: [200, 200], rotationDeg: 0, drop: [0, 1] } };
  const c = arc('c', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 2], [0, 1]));
  const ps = intersectionSnapCandidates(withStrokes(base, [c]), [[-400, -400], [400, 400]]).filter(s => s.ref.k === 'p');
  const fs = new Set(ps.map(s => { const f = (s.ref as Extract<SnapRef, { k: 'p' }>).f; return f[0] / f[1]; }));
  expect(fs.has(1 / 12)).toBe(true);
  expect([...fs].every(f => Number.isInteger(f * 12))).toBe(true);
});
