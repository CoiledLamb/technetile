/// <reference types="vite/client" />
import { beforeAll, describe, expect, test } from 'vitest';
import { closestParam, length, pointAt, type Curve } from '../../src/kernel/curves';
import type { Domain } from '../../src/kernel/instantiate';
import type { Planar } from '../../src/kernel/planar';
import { glue, locateFace, type Torus, type TorusFace } from '../../src/kernel/torus';
import { isSliver } from '../../src/kernel/guards';
import type { Geometry, Vec2 } from '../../src/kernel/types';
import { arc, bigArc500, centreTriangle, circleInTile, circleTangentToDiagonal, cleanDeep, full, g, greyCube, hex, line, planks, poured, runningBond, seg, sixLinesThroughCentre, sq, T, tri, withStrokes } from './helpers';

const octagonDot = Object.values(import.meta.glob<{ geometry: Geometry }>('../../starters/geometry/octagon-dot.json', { eager: true, import: 'default' }))[0].geometry;
const chi = (f: TorusFace) => (f.wraps.length === 0 ? 1 : 0) - f.holeCount;
const euler = (t: Torus) => t.eulerVertexCount - t.edges.length + t.faces.reduce((s,f) => s + chi(f), 0);

// ---------------------------------------------------------------------------------------------
// Brief tests

test('grey cube', () => { const t = T(greyCube()); expect(t.faces).toHaveLength(1); const f = t.faces[0]; expect(f.areaMm2).toBeCloseTo(90000, 6); expect(f.holeCount).toBe(0); expect(f.wraps).toEqual([]); expect(f.minAngleDeg).toBeCloseTo(90, 6); expect(f.minWidthMm).toBeCloseTo(300, 2); expect(f.boundaryDegrees).toEqual([4,4,4,4]); expect(euler(t)).toBe(0); });
test('2×1 repeat', () => expect(T({ ...greyCube(), repeat:[2,1] }).faces.map(f => f.areaMm2)).toEqual([expect.closeTo(90000,6), expect.closeTo(90000,6)]));
test('running bond: 6 degree-3 boundary vertices', () => { const f = T(runningBond()).faces; expect(f).toHaveLength(1); expect(f[0].areaMm2).toBeCloseTo(180000, 6); expect(f[0].boundaryDegrees).toEqual([3,3,3,3,3,3]); });
test('endless planks: wraps, finite metrics, Euler holds', () => { const t = T({ ...greyCube(), erasures:[{ stroke:'sk.v.0.0', near:[0,0.5] }] }); expect(t.faces[0].wraps).toHaveLength(1); expect(t.faces[0].perimeterMm).toBeCloseTo(600, 6); expect(t.faces[0].minAngleDeg).toBe(180); expect(euler(t)).toBe(0); });
test('poured: one face, two wraps, finite sentinels', () => { const t = T({ ...greyCube(), erasures:[{ stroke:'sk.v.0.0', near:[0,0.5] }, { stroke:'sk.h.0.0', near:[0.5,0] }] }); expect(t.faces).toHaveLength(1); expect(t.faces[0].wraps).toHaveLength(2); expect(t.faces[0].minWidthMm).toBe(300); expect(Number.isFinite(t.faces[0].perimeterMm)).toBe(true); expect(euler(t)).toBe(0); });
test('circle in tile: exact areas, closed edge, Euler', () => { const t = T(circleInTile(75)); const ring = t.faces.find(f => f.holeCount === 1)!; expect(ring.areaMm2).toBeCloseTo(90000 - Math.PI*75*75, 6); expect(t.edges.filter(e => e.closed)).toHaveLength(1); expect(euler(t)).toBe(0); });
test('centre triangle cut', () => { const t = T(centreTriangle()); expect(t.faces.map(f => f.areaMm2).sort((a,b) => a-b)).toEqual([expect.closeTo(45000,6), expect.closeTo(45000,6), expect.closeTo(90000,6)]); expect(Math.min(...t.faces.map(f => f.minAngleDeg))).toBeCloseTo(45, 6); });
test('collinear strokes join into one geometric edge', () => { const t = T(withStrokes(greyCube(), [seg('l', g(0,0,[0,1],[1,2]), g(0,0,[1,4],[1,2])), seg('r', g(0,0,[1,4],[1,2]), g(0,0,[1,1],[1,2]))])); expect(t.edges.find(e => e.strokes.includes('l'))!.strokes).toEqual(expect.arrayContaining(['l','r'])); });
test('big arc, areas sum exactly (RF4)', () => { const t = T(withStrokes(greyCube(), [bigArc500()])); expect(t.faces.reduce((s,f) => s + f.areaMm2, 0)).toBeCloseTo(90000, 6); expect(euler(t)).toBe(0); });
test('drawing reflows when cell size changes', () => { const ratios = (geom: Geometry) => T(geom).faces.map(f => f.areaMm2 / (geom.skeleton.cellMm[0]*geom.skeleton.cellMm[1])).sort((a, b) => a - b); const big = centreTriangle(); big.skeleton.cellMm = [800,400]; expect(ratios(big)).toEqual(ratios(centreTriangle()).map(r => expect.closeTo(r, 9))); });
test.each([[300, 300], [400, 300], [300, 400], [360, 300]])('x-snaps re-resolve after an aspect change: octagon-dot at %i×%i', (w, h) => {
  // The dot's corners are x-snaps of the joints with the corner guide circle through the cell
  // centre (r = |(w/2, h/2)|): at (±(w − r), 0) and (0, ±(h − r)). Under a non-uniform aspect the
  // area ratios change, so only a true re-resolve gives the dot area 2(w − r)(h − r).
  const geom: Geometry = { ...octagonDot, skeleton: { ...octagonDot.skeleton, cellMm: [w, h] } };
  const r = Math.hypot(w / 2, h / 2), dot = 2 * (w - r) * (h - r);
  expect(T(geom).faces.map(f => f.areaMm2).sort((a, b) => a - b)).toEqual([expect.closeTo(dot, 6), expect.closeTo(w * h - dot, 6)]);
});
test('locateFace round-trips interiorPoint', () => { for (const geom of [greyCube(), circleInTile(75), centreTriangle(), runningBond()]) { const { domain, P, t } = full(geom); for (const f of t.faces) expect(locateFace(domain, P, t, f.interiorPoint)).toBe(f.id); } });

// ---------------------------------------------------------------------------------------------
// Structural invariants Task 7 relies on, over many lattices

const tangentCircles = (): Geometry => withStrokes(greyCube(), [arc('c1', g(0,0,[3,8],[1,2]), g(0,0,[1,2],[1,2])), arc('c2', g(0,0,[5,8],[1,2]), g(0,0,[1,2],[1,2]))]);

const cases: [string, Geometry][] = [
  ['grey cube', greyCube()],
  ['triangle', { ...greyCube(), skeleton: tri(300) }],
  ['hexagon', { ...greyCube(), skeleton: hex(300) }],
  ['45° square', { ...greyCube(), skeleton: { ...sq(300, 300), rotationDeg: 45 } }],
  ['30° triangle 2×1', { ...greyCube(), skeleton: { ...tri(200), rotationDeg: 30 }, repeat: [2, 1] }],
  ['2×2 repeat', { ...greyCube(), repeat: [2, 2] }],
  ['running bond', runningBond()],
  ['centre triangle', centreTriangle()],
  ['six lines', sixLinesThroughCentre()],
  ['circle in tile', circleInTile(75)],
  ['tangent circles (RF5)', tangentCircles()],
  ['circle tangent to joints (RF5)', withStrokes(greyCube(), [arc('c', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[1,1]))])],
  ['diagonal tangency (RF5)', circleTangentToDiagonal()],
  ['big arc (RF4)', withStrokes(greyCube(), [bigArc500()])],
  ['long segment (RF4)', withStrokes(greyCube(), [seg('long', g(0,0,[1,3],[1,4]), g(3,2,[1,3],[1,4]))])],
  ['periodic diagonal', withStrokes(greyCube(), [line('d', g(0,0,[1,4],[0,1]), g(0,0,[5,4],[1,1]))])],
  ['planks', planks()],
  ['planks with a hole', { ...circleInTile(75), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] }],
  ['poured', poured()],
  ['poured with a circle', { ...circleInTile(75), erasures: poured().erasures }],
  ['dangling stub', withStrokes(greyCube(), [seg('stub', g(0,0,[0,1],[1,2]), g(0,0,[1,4],[1,2]))])],
  ['floating segment', withStrokes(greyCube(), [seg('float', g(0,0,[2,3],[2,3]), g(0,0,[5,6],[5,6]))])],
];

const endOf = (c: Curve, reversed: boolean): Vec2 => pointAt(c, c.kind === 'seg' ? (reversed ? 0 : 1) : (reversed ? c.t0 : c.t1));
const startOf = (c: Curve, reversed: boolean): Vec2 => endOf(c, !reversed);
/** Distance between p and q modulo the period lattice. */
function torusDist(d: Domain, p: Vec2, q: Vec2): number {
  const det = d.A[0] * d.B[1] - d.A[1] * d.B[0];
  const w: Vec2 = [q[0] - p[0], q[1] - p[1]];
  const m = Math.round((w[0] * d.B[1] - w[1] * d.B[0]) / det), n = Math.round((d.A[0] * w[1] - d.A[1] * w[0]) / det);
  return Math.hypot(w[0] - m * d.A[0] - n * d.B[0], w[1] - m * d.A[1] - n * d.B[1]);
}

describe.each(cases)('%s', (_, geom) => {
  let domain: Domain, P: Planar, t: Torus;
  beforeAll(() => ({ domain, P, t } = full(geom)));

  test('Euler relation on the torus', () => expect(euler(t)).toBe(0));
  test('areas sum to the period', () => {
    const det = Math.abs(domain.A[0] * domain.B[1] - domain.A[1] * domain.B[0]);
    expect(t.faces.reduce((s, f) => s + f.areaMm2, 0)).toBeCloseTo(det, 6);
    expect(t.faces.every(f => f.areaMm2 > 0)).toBe(true);
  });
  test('parts partition the planar faces; ids are indices; first part at offset 0', () => {
    const seen = t.faces.flatMap(f => f.parts.map(p => p.planarFace)).sort((a, b) => a - b);
    expect(seen).toEqual(P.faces.map(f => f.id));
    t.faces.forEach((f, i) => { expect(f.id).toBe(i); expect(f.parts[0].offset).toEqual([0, 0]); });
    t.edges.forEach((e, i) => expect(e.id).toBe(i));
    t.faces.forEach(f => expect(f.areaMm2).toBeCloseTo(f.parts.reduce((s, p) => s + P.faces[p.planarFace].areaMm2, 0), 9));
  });
  test('every real planar edge is in exactly one torus edge; chains are continuous on the torus', () => {
    const used = t.edges.flatMap(e => e.pieces.map(p => p.edge)).sort((a, b) => a - b);
    expect(used).toEqual(P.edges.filter(e => !e.virtual).map(e => e.id));
    for (const e of t.edges) {
      const n = e.pieces.length;
      for (let k = 0; k < n; k++) {
        if (k + 1 === n && !e.closed) break;
        const a = e.pieces[k], b = e.pieces[(k + 1) % n];
        expect(torusDist(domain, endOf(P.edges[a.edge].curve, a.reversed), startOf(P.edges[b.edge].curve, b.reversed))).toBeLessThan(10 * domain.tolMm);
      }
      // left/right agree with the planar faces of every piece
      const faceOf = (pf: number) => t.faces.findIndex(f => f.parts.some(p => p.planarFace === pf));
      for (const p of e.pieces) {
        const h = 2 * p.edge + (p.reversed ? 1 : 0);
        expect(faceOf(P.faceOfHalf[h])).toBe(e.left);
        expect(faceOf(P.faceOfHalf[h ^ 1])).toBe(e.right);
      }
      expect(e.lengthMm).toBeCloseTo(e.pieces.reduce((s, p) => s + length(P.edges[p.edge].curve), 0), 9);
      expect(Math.hypot(...e.midTangent)).toBeCloseTo(1, 12);
    }
  });
  test('interiorPoint locates to its own face, also from other period copies', () => {
    for (const f of t.faces) {
      expect(locateFace(domain, P, t, f.interiorPoint)).toBe(f.id);
      const p: Vec2 = [f.interiorPoint[0] + 3 * domain.A[0] - 2 * domain.B[0], f.interiorPoint[1] + 3 * domain.A[1] - 2 * domain.B[1]];
      expect(locateFace(domain, P, t, p)).toBe(f.id);
    }
  });
  test('metrics are in range', () => {
    for (const f of t.faces) {
      expect(f.minAngleDeg).toBeGreaterThanOrEqual(0);
      expect(f.minAngleDeg).toBeLessThanOrEqual(360);
      expect(f.minWidthMm).toBeGreaterThan(0);
      expect(f.holeCount).toBeGreaterThanOrEqual(0);
      expect(f.boundaryDegrees).toEqual([...f.boundaryDegrees].sort((a, b) => a - b));
      expect(f.principalAxisRad).toBeGreaterThan(-Math.PI / 2 - 1e-12);
      expect(f.principalAxisRad).toBeLessThanOrEqual(Math.PI / 2 + 1e-12);
    }
  });
  test('corners: a degree-d real vertex contributes d corner occurrences over all faces', () => {
    const counts = new Map<number, number>();
    for (const f of t.faces) for (const d of f.boundaryDegrees) counts.set(d, (counts.get(d) ?? 0) + 1);
    let vertices = 0;
    for (const [d, n] of counts) { expect(n % d).toBe(0); vertices += n / d; }
    expect(vertices).toBe(t.realVertices.length);
  });
  test('perimeters sum to twice the non-dangling edge length', () => {
    const edgeLen = t.edges.filter(e => !e.dangling).reduce((s, e) => s + e.lengthMm, 0);
    expect(t.faces.reduce((s, f) => s + f.perimeterMm, 0)).toBeCloseTo(2 * edgeLen, 6);
  });
  test('JSON-lossless, finite, no −0', () => { expect(cleanDeep(t)).toBe(true); expect(JSON.parse(JSON.stringify(t))).toEqual(t); });
  test('deterministic', () => expect(full(geom).t).toEqual(t));
});

// ---------------------------------------------------------------------------------------------
// Details

describe('details', () => {
  test('triangle lattice: two 60° faces, one degree-6 vertex, three edges', () => {
    const t = T({ ...greyCube(), skeleton: tri(300) });
    expect(t.faces).toHaveLength(2);
    for (const f of t.faces) {
      expect(f.areaMm2).toBeCloseTo((Math.sqrt(3) / 4) * 90000, 6);
      expect(f.minAngleDeg).toBeCloseTo(60, 6);
      expect(f.boundaryDegrees).toEqual([6, 6, 6]);
      expect(f.perimeterMm).toBeCloseTo(900, 6);
      expect(f.minWidthMm).toBeCloseTo(300 / Math.sqrt(3), 1);
    }
    expect(t.realVertices).toHaveLength(1);
    expect(t.edges).toHaveLength(3);
  });
  test('hexagon lattice: one 120° face, two degree-3 vertices, three edges', () => {
    const t = T({ ...greyCube(), skeleton: hex(100) });
    expect(t.faces).toHaveLength(1);
    const f = t.faces[0];
    expect(f.areaMm2).toBeCloseTo(((3 * Math.sqrt(3)) / 2) * 10000, 6);
    expect(f.minAngleDeg).toBeCloseTo(120, 6);
    expect(f.boundaryDegrees).toEqual([3, 3, 3, 3, 3, 3]);
    expect(f.minWidthMm).toBeCloseTo(100 * Math.sqrt(3), 1);
    expect(t.realVertices).toHaveLength(2);
    expect(t.edges).toHaveLength(3);
  });
  test('2×2 repeat: four squares, four vertices, eight edges', () => {
    const t = T({ ...greyCube(), repeat: [2, 2] });
    expect(t.faces.map(f => f.areaMm2)).toEqual(Array(4).fill(expect.closeTo(90000, 6)));
    expect(t.realVertices).toHaveLength(4);
    expect(t.edges).toHaveLength(8);
    expect(t.faces.every(f => f.boundaryDegrees.join() === '4,4,4,4')).toBe(true);
  });
  test('grey cube edges: two straight 300 mm joints between the face and itself', () => {
    const t = T(greyCube());
    expect(t.edges).toHaveLength(2);
    for (const e of t.edges) {
      expect(e).toMatchObject({ kind: 'seg', closed: false, dangling: false, left: 0, right: 0 });
      expect(e.lengthMm).toBeCloseTo(300, 9);
      expect(e.radius).toBeUndefined();
    }
    expect(t.edges.map(e => Math.abs(e.midTangent[0])).sort()).toEqual([expect.closeTo(0, 12), expect.closeTo(1, 12)]);
    expect(t.realVertices).toHaveLength(1);
    expect(t.eulerVertexCount).toBe(1);
    expect(t.faces[0].perimeterMm).toBeCloseTo(1200, 6);
    expect(t.faces[0].principalAxisRad).toBe(0);
  });
  test('circle edge: closed arc with radius and centre (mod period); disk is its own face', () => {
    const { domain, P, t } = full(circleInTile(75));
    const c = t.edges.find(e => e.closed)!;
    expect(c).toMatchObject({ kind: 'arc', radius: 75, strokes: ['circle'], dangling: false });
    expect(torusDist(domain, c.centre!, [150, 150])).toBeLessThan(1e-9);
    expect(c.lengthMm).toBeCloseTo(150 * Math.PI, 9);
    const disk = t.faces.find(f => f.holeCount === 0)!;
    expect(disk.areaMm2).toBeCloseTo(Math.PI * 75 * 75, 6);
    expect(disk.minAngleDeg).toBe(180);
    expect(disk.boundaryDegrees).toEqual([]);
    // Flattened chords lie up to flatMm inside the arc, so the width reads at most 2·flatMm short (+ polylabel precision).
    expect(disk.minWidthMm).toBeLessThanOrEqual(150);
    expect(disk.minWidthMm).toBeGreaterThan(150 - 4 * domain.flatMm);
    expect(P.faces.length).toBeGreaterThan(t.faces.length); // the disk is cut by F's sides into several parts
    expect(disk.perimeterMm).toBeCloseTo(150 * Math.PI, 6);
    expect(torusDist(domain, disk.centroid, [150, 150])).toBeLessThan(1e-6);
    expect(t.eulerVertexCount).toBe(2);
  });
  test('planks: one closed straight edge, wrap along A, axis along the wrap', () => {
    const t = T(planks());
    expect(t.edges).toHaveLength(1);
    expect(t.edges[0]).toMatchObject({ closed: true, kind: 'seg', left: 0, right: 0 });
    expect(t.faces[0].wraps).toEqual([[1, 0]]);
    expect(t.faces[0].holeCount).toBe(0);
    expect(t.faces[0].minWidthMm).toBeCloseTo(300, 1);
    expect(t.faces[0].principalAxisRad).toBe(0);
    expect(t.faces[0].boundaryDegrees).toEqual([]);
  });
  test('planks with a hole: one wrap, one hole, width = the neck from a hole to a joint', () => {
    const t = T({ ...circleInTile(75), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] });
    const plank = t.faces.find(f => f.wraps.length === 1)!;
    expect(plank.holeCount).toBe(1);
    expect(plank.areaMm2).toBeCloseTo(90000 - Math.PI * 75 * 75, 6);
    expect(plank.perimeterMm).toBeCloseTo(600 + 150 * Math.PI, 6);
    // The widest disc (175 mm) touches a joint and two circles; the narrowest place (§12.6) is the
    // neck from a circle straight to a joint: 150 − 75 mm.
    expect(plank.minWidthMm).toBeCloseTo(75, 6);
  });
  test('two plank rows: two closed lines, two wrapping faces of width 150', () => {
    // m cuts the vertical joint at (0,150), so erasing it takes two erasures.
    const t = T({ ...withStrokes(greyCube(), [line('m', g(0,0,[0,1],[1,2]), g(0,0,[1,1],[1,2]))]), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.25] }, { stroke: 'sk.v.0.0', near: [0, 0.75] }] });
    expect(t.edges.filter(e => e.closed)).toHaveLength(2);
    expect(t.faces).toHaveLength(2);
    for (const f of t.faces) { expect(f.wraps).toEqual([[1, 0]]); expect(f.areaMm2).toBeCloseTo(45000, 6); expect(f.minWidthMm).toBeCloseTo(150, 1); }
    expect(euler(t)).toBe(0);
  });
  test('vertical planks wrap along B with axis π/2', () => {
    const t = T({ ...greyCube(), erasures: [{ stroke: 'sk.h.0.0', near: [0.5, 0] }] });
    expect(t.faces[0].wraps).toEqual([[0, 1]]);
    expect(t.faces[0].principalAxisRad).toBeCloseTo(Math.PI / 2, 12);
  });
  test('poured: whole period, no real edges, centre of F as interior point', () => {
    const { domain, t } = full(poured());
    const f = t.faces[0];
    expect(t.edges).toHaveLength(0);
    expect(t.realVertices).toHaveLength(0);
    expect(f.wraps).toEqual([[0, 1], [1, 0]]);
    expect(f.perimeterMm).toBe(0);
    expect(f.minAngleDeg).toBe(180);
    expect(f.principalAxisRad).toBe(0);
    expect(f.interiorPoint).toEqual([domain.O[0] + 0.5 * domain.A[0] + 0.5 * domain.B[0], domain.O[1] + 0.5 * domain.A[1] + 0.5 * domain.B[1]]);
  });
  // Two-wrap faces with holes are measured on a 3 × 3 block of copies (final-review I3): 2 × inradius
  // of the unwrapped face, and (§12.6) its necks on the exact curves, whichever is narrower.
  const discs = (r: number): Geometry => ({ ...circleInTile(r), erasures: poured().erasures });
  test.each([75, 145])('poured with a circle r = %i: one hole, two wraps, width = the bridge between neighbouring circles', r => {
    const { t } = full(discs(r));
    const f = t.faces.find(x => x.wraps.length === 2)!;
    expect(f.holeCount).toBe(1);
    // The widest disc (2 × (150√2 − r)) sits on a cell corner between four circles; the bridge
    // between two neighbouring circles is narrower: 300 − 2r.
    expect(f.minWidthMm).toBeCloseTo(300 - 2 * r, 6);
    expect(isSliver(f)).toBe(r === 145); // the 10 mm bridges at r = 145 are what chips
  });
  test('a two-wrap face of 10 mm channels between square holes is a sliver', () => {
    // Poured plus a square from (5,5) to (295,295): the face around it is a grid of 10 mm channels
    // whose widest disc sits at a crossing, touching four square corners 5√2 mm away; the channels
    // themselves are 10 mm necks between neighbouring squares' parallel sides.
    const k = (u: number, v: number) => g(0, 0, [u, 60], [v, 60]);
    const geom = { ...withStrokes(greyCube(), [seg('s1', k(1, 1), k(59, 1)), seg('s2', k(59, 1), k(59, 59)), seg('s3', k(59, 59), k(1, 59)), seg('s4', k(1, 59), k(1, 1))]), erasures: poured().erasures };
    const { t } = full(geom);
    const f = t.faces.find(x => x.wraps.length === 2)!;
    expect(f.holeCount).toBe(1);
    expect(f.minWidthMm).toBeCloseTo(10, 6);
    expect(isSliver(f)).toBe(true);
  });
  test('a two-wrap face with only a slit is measured too, not read as the whole torus', () => {
    // Poured plus one dangling slit from (100,150) to (200,150): real boundary but no area hole. The
    // widest disc is centred on a cell corner, touching four slit ends √(100² + 150²) mm away; the
    // neck from the slit to its copy one period up is narrower: 300 mm.
    const { t } = full({ ...withStrokes(greyCube(), [seg('d', g(0, 0, [1, 3], [1, 2]), g(0, 0, [2, 3], [1, 2]))]), erasures: poured().erasures });
    expect(t.faces).toHaveLength(1);
    expect(t.faces[0].wraps).toHaveLength(2);
    expect(t.faces[0].minWidthMm).toBeCloseTo(300, 6);
  });
  test.each([
    ['grey cube', greyCube(), 300, 300],
    ['oblong', { ...greyCube(), skeleton: sq(600, 300) }, 600, 300],
    ['running bond', runningBond(), 600, 300],
  ] as const)('offsets unwrap the parts into one whole brick: %s', (_, geom, w, h) => {
    // L-face at (+1,0) from the R-face, D-face at (0,+1) from the U-face: parts land adjacent.
    const { domain, P, t } = full(geom as Geometry);
    const pts = t.faces[0].parts.flatMap(p => P.faces[p.planarFace].ring.map(q => [q[0] + p.offset[0] * domain.A[0] + p.offset[1] * domain.B[0], q[1] + p.offset[0] * domain.A[1] + p.offset[1] * domain.B[1]]));
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(w, 9);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(h, 9);
    expect(t.faces[0].parts.length).toBeGreaterThan(1);
  });
  const verticalPlanks = (): Geometry => ({ ...greyCube(), skeleton: sq(600, 300), erasures: [{ stroke: 'sk.h.0.0', near: [0.5, 0] }] });
  /** 1200×300 planks plus a periodic line `v` of the cell height above the joint: a thin wrapping strip. */
  const thinStrip = (v: [number, number]): Geometry => withStrokes({ ...planks(), skeleton: sq(1200, 300) }, [line('t', g(0,0,[0,1],v), g(0,0,[1,1],v))]);
  test.each([
    ['grey-cube planks', planks(), [300]],
    ['1200×300 planks', { ...planks(), skeleton: sq(1200, 300) }, [300]],
    ['oblong 600×300 vertical planks', verticalPlanks(), [600]],
    ['1200×300 brick', { ...greyCube(), skeleton: sq(1200, 300) }, [300]],
    ['45° planks', { ...planks(), skeleton: { ...sq(300, 300), rotationDeg: 45 } }, [300]],
    ['1200×300 planks with a 15 mm strip', thinStrip([1, 20]), [15, 285]],
    ['1200×300 planks with a 3 mm strip', thinStrip([1, 100]), [3, 297]],
    ['1200×300 planks with a 0.3 mm strip', thinStrip([1, 1000]), [0.3, 299.7]],
  ] as const)('ridge faces: exact width, never above the truth: %s', (_, geom, widths) => {
    const { domain, t } = full(geom as Geometry);
    const got = t.faces.map(f => f.minWidthMm).sort((a, b) => a - b);
    expect(got).toHaveLength(widths.length);
    got.forEach((w, i) => {
      expect(w).toBeLessThanOrEqual(widths[i] + 1e-9 * widths[i]);
      expect(w).toBeGreaterThan(widths[i] - domain.flatMm);
    });
  });
  test.each([
    // polylabel at precision flatMm subdivides the whole ridge of equally wide centres
    // (~length / flatMm cells): 39 ms on the vertical planks before the inradius certificate;
    // 8 ms on the 3 mm strip while its coarse polylabel still ran at U/64. ≤ 0.15 ms now.
    ['oblong 600×300 vertical planks', verticalPlanks()],
    ['1200×300 planks with a 3 mm strip', thinStrip([1, 100])],
    ['1200×300 planks with a 0.3 mm strip', thinStrip([1, 1000])],
  ])('perf: polylabel does not crawl the ridge of %s', (_, geom) => {
    const { domain, P } = full(geom);
    for (let i = 0; i < 5; i++) glue(domain, P);
    const ts: number[] = [];
    for (let i = 0; i < 20; i++) { const t0 = performance.now(); glue(domain, P); ts.push(performance.now() - t0); }
    ts.sort((a, b) => a - b);
    expect(ts[10]).toBeLessThan(5);
  });
  test('oblong brick axis follows the long side', () => {
    expect(T({ ...greyCube(), skeleton: sq(600, 300) }).faces[0].principalAxisRad).toBeCloseTo(0, 12);
    expect(T({ ...greyCube(), skeleton: sq(300, 600) }).faces[0].principalAxisRad).toBeCloseTo(Math.PI / 2, 12);
  });
  test('dangling stub: peeled, excluded from perimeter, still a boundary corner', () => {
    const t = T(withStrokes(greyCube(), [seg('stub', g(0,0,[0,1],[1,2]), g(0,0,[1,4],[1,2]))]));
    const stub = t.edges.find(e => e.strokes.includes('stub'))!;
    expect(stub.dangling).toBe(true);
    expect(t.edges.filter(e => e.dangling)).toHaveLength(1);
    const f = t.faces[0];
    expect(f.perimeterMm).toBeCloseTo(1200, 6);
    expect(f.holeCount).toBe(0);
    expect(f.boundaryDegrees).toEqual([1, 3, 3, 3, 4, 4, 4, 4]);
    expect(f.minAngleDeg).toBeCloseTo(90, 6);
  });
  test('floating segment: dangling, one hole cycle', () => {
    const t = T(withStrokes(greyCube(), [seg('float', g(0,0,[2,3],[2,3]), g(0,0,[5,6],[5,6]))]));
    expect(t.edges.find(e => e.strokes.includes('float'))!.dangling).toBe(true);
    expect(t.faces[0].holeCount).toBe(1);
    expect(t.faces[0].perimeterMm).toBeCloseTo(1200, 6);
  });
  test('tangent circles: cusp corners give a 0° angle; disks stay smooth (RF5)', () => {
    const t = T(tangentCircles());
    const disks = t.faces.filter(f => Math.abs(f.areaMm2 - Math.PI * 37.5 ** 2) < 1e-6);
    expect(disks).toHaveLength(2);
    for (const d of disks) { expect(d.minAngleDeg).toBeCloseTo(180, 6); expect(d.boundaryDegrees).toEqual([4]); }
    const outer = t.faces.find(f => f.holeCount === 1)!;
    expect(outer.minAngleDeg).toBe(0);
    expect(t.realVertices).toHaveLength(2);
  });
  test('periodic diagonal through the joint crossing is not closed; one off it is', () => {
    const through = T(withStrokes(greyCube(), [line('d', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[1,1]))]));
    expect(through.edges.filter(e => e.closed)).toHaveLength(0);
    expect(through.faces.map(f => f.areaMm2)).toEqual([expect.closeTo(45000, 6), expect.closeTo(45000, 6)]);
    expect(Math.min(...through.faces.map(f => f.minAngleDeg))).toBeCloseTo(45, 6);
  });
  test.each([
    // Arcs r = 1350 and r = 1125, internally tangent at (450, 900): a 4 mm² crescent 0.06 mm wide.
    ['crescent between nearly tangent arcs', {"skeleton":{"lattice":"square","cellMm":[450,450],"rotationDeg":0,"drop":[0,1],"intervals":{"x":[2,3]}},"repeat":[1,2],"strokes":[{"id":"s0","kind":"arc","c":{"k":"g","i":1,"j":1,"u":[1,1],"v":[1,1]},"r":{"k":"g","i":1,"j":-1,"u":[1,1],"v":[0,1]},"from":{"k":"g","i":0,"j":1,"u":[0,1],"v":[1,1]},"to":{"k":"g","i":0,"j":-1,"u":[0,1],"v":[1,2]}},{"id":"s1","kind":"arc","c":{"k":"g","i":-1,"j":0,"u":[1,2],"v":[0,1]},"r":{"k":"g","i":1,"j":1,"u":[0,1],"v":[1,1]},"from":{"k":"g","i":0,"j":0,"u":[1,2],"v":[0,1]},"to":{"k":"g","i":1,"j":-1,"u":[1,1],"v":[1,2]}},{"id":"s2","kind":"seg","p":{"k":"g","i":-1,"j":-1,"u":[1,2],"v":[1,2]},"q":{"k":"g","i":1,"j":0,"u":[1,2],"v":[1,1]}}],"erasures":[],"roles":[]}],
    // An r = 1546 arc and a chord bound a 0.08 mm² lune.
    ['lune between a big arc and a chord', {"skeleton":{"lattice":"square","cellMm":[600,300],"rotationDeg":0,"drop":[1,2]},"repeat":[2,2],"strokes":[{"id":"s0","kind":"arc","c":{"k":"g","i":0,"j":1,"u":[5,8],"v":[3,4]},"r":{"k":"g","i":-1,"j":0,"u":[-1,4],"v":[1,2]},"from":{"k":"g","i":0,"j":0,"u":[1,2],"v":[0,1]},"to":{"k":"g","i":1,"j":1,"u":[1,4],"v":[1,1]}},{"id":"s1","kind":"line","p":{"k":"g","i":-1,"j":-1,"u":[3,4],"v":[1,2]},"q":{"k":"g","i":1,"j":0,"u":[-3,8],"v":[3,4]}},{"id":"s2","kind":"seg","p":{"k":"g","i":0,"j":0,"u":[3,4],"v":[1,2]},"q":{"k":"g","i":0,"j":-1,"u":[7,8],"v":[1,4]}}],"erasures":[],"roles":[]}],
  ])('locateFace is exact in faces narrower than flatMm: %s', (_, geom) => {
    // Found by a randomized sweep: flattened pointInFace put these interior points in a neighbour.
    const { domain, P, t } = full(geom as unknown as Geometry);
    for (const f of t.faces) expect(locateFace(domain, P, t, f.interiorPoint)).toBe(f.id);
    expect(euler(t)).toBe(0);
  });
  test('locateFace: −1 is never returned for interior points; distinct faces stay distinct', () => {
    const { domain, P, t } = full(centreTriangle());
    const ids = t.faces.map(f => locateFace(domain, P, t, f.interiorPoint));
    expect(new Set(ids).size).toBe(3);
  });
});

describe('locateFace on F\'s sides and in every period copy (Task 8 regression)', () => {
  const geoms: [string, Geometry][] = [
    ['greyCube', greyCube()], ['circleInTile(75)', circleInTile(75)], ['centreTriangle', centreTriangle()],
    ['runningBond', runningBond()], ['planks', planks()], ['poured', poured()],
    ['hexagon', { ...greyCube(), skeleton: hex(200) }], ['triangle', { ...greyCube(), skeleton: tri(300) }],
    ['rotated 2:1', { ...greyCube(), skeleton: { ...sq(600, 300), rotationDeg: 45 } }],
  ];
  const at = (d: Domain, al: number, be: number): Vec2 => [d.O[0] + al * d.A[0] + be * d.B[0], d.O[1] + al * d.A[1] + be * d.B[1]];
  /** Distance from p (any period copy) to the nearest real planar edge. */
  function realDist(d: Domain, P: Planar, p: Vec2): number {
    let best = Infinity;
    for (let m = -1; m <= 1; m++) for (let n = -1; n <= 1; n++) {
      const q: Vec2 = [p[0] + m * d.A[0] + n * d.B[0], p[1] + m * d.A[1] + n * d.B[1]];
      for (const e of P.edges) if (!e.virtual) best = Math.min(best, closestParam(e.curve, q).dist);
    }
    return best;
  }
  test.each(geoms)('points exactly on L, R, D, U and the corners locate: %s', (_, geom) => {
    const { domain, P, t } = full(geom);
    const fr = [0, 0.1, 0.25, 1 / 3, 0.5, 0.61, 0.75, 0.9, 1];
    const pts: Vec2[] = [];
    for (const s of fr) pts.push(at(domain, 0, s), at(domain, 1, s), at(domain, s, 0), at(domain, s, 1));
    let checked = 0;
    for (const p of pts) {
      if (realDist(domain, P, p) <= domain.tolMm) continue;
      const id = locateFace(domain, P, t, p);
      expect(id, `[${p}]`).toBeGreaterThanOrEqual(0);
      for (const [m, n] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, -3]]) {
        expect(locateFace(domain, P, t, [p[0] + m * domain.A[0] + n * domain.B[0], p[1] + m * domain.A[1] + n * domain.B[1]])).toBe(id);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
  test.each(geoms)('interiorPoint ± A, ± B locates to its face: %s', (_, geom) => {
    const { domain, P, t } = full(geom);
    for (const f of t.faces) {
      for (const [m, n] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        expect(locateFace(domain, P, t, [f.interiorPoint[0] + m * domain.A[0] + n * domain.B[0], f.interiorPoint[1] + m * domain.A[1] + n * domain.B[1]])).toBe(f.id);
      }
    }
  });
});

test('corners: one per boundary vertex occurrence, the sharpest giving minAngleDeg', () => {
  for (const geom of [greyCube(), runningBond(), centreTriangle(), octagonDot, { ...circleInTile(145), erasures: poured().erasures }]) {
    const t = T(geom);
    for (const f of t.faces) {
      expect(f.corners).toHaveLength(f.boundaryDegrees.length);
      expect(f.corners.length === 0 ? 180 : Math.min(...f.corners.map(c => c.angleDeg))).toBeCloseTo(f.minAngleDeg, 9);
    }
  }
});
