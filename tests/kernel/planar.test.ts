import { beforeAll, describe, expect, test } from 'vitest';
import { pointAt } from '../../src/kernel/curves';
import { instantiate } from '../../src/kernel/instantiate';
import { buildPlanar, pointInFace, type Planar } from '../../src/kernel/planar';
import type { Geometry } from '../../src/kernel/types';
import { arc, bigArc500, circleTangentToDiagonal, g, greyCube, hex, maxDegree, seg, sixLinesThroughCentre, sq, touchVertices, tri, withStrokes, xs } from './helpers';

const areaSum = (p: Planar) => p.faces.reduce((s, f) => s + f.areaMm2, 0);
const build = (geom: Geometry) => { const r = instantiate(geom); return buildPlanar(r.domain, r.pieces); };

// ---------------------------------------------------------------------------------------------
// Brief tests (R4: the tangent circles are r = 37.5 at (3/8,1/2) and (5/8,1/2))

test('grey cube planar area = period, exactly', () => expect(areaSum(build(greyCube()))).toBeCloseTo(90000, 6));
test('stroke over skeleton merges (RF1)', () => { const P = build(withStrokes(greyCube(), [seg('dup', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[0,1]))])); expect(P.edges.filter(e => !e.virtual).length).toBe(build(greyCube()).edges.filter(e => !e.virtual).length); expect(P.faces.every(f => f.areaMm2 > 1)).toBe(true); });
test('partial collinear overlap merges (RF1)', () => { const P = build(withStrokes(greyCube(), [seg('half', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[0,1]))])); expect(P.faces.every(f => f.areaMm2 > 1)).toBe(true); expect(areaSum(P)).toBeCloseTo(90000, 6); });
test('multi-period stroke overlapping its own translate (RF1)', () => { const P = build(withStrokes(greyCube(), [seg('long', g(0,0,[0,1],[1,2]), g(2,0,[0,1],[1,2]))])); expect(P.faces.every(f => f.areaMm2 > 1)).toBe(true); });
test('six lines through cell centre weld to one vertex (RF2)', () => { const P = build(sixLinesThroughCentre()); expect(maxDegree(P)).toBe(12); expect(areaSum(P)).toBeCloseTo(90000, 6); expect(P.faces.every(f => f.areaMm2 > 1)).toBe(true); });
test('circle tangent to joint lines: 2 touch vertices on the torus (RF5)', () => { const P = build(withStrokes(greyCube(), [arc('c', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[1,1]))])); expect(areaSum(P)).toBeCloseTo(90000, 6); expect(touchVertices(P)).toBe(2); });
test('two tangent circles share one vertex (RF5)', () => { const P = build(withStrokes(greyCube(), [arc('c1', g(0,0,[3,8],[1,2]), g(0,0,[1,2],[1,2])), arc('c2', g(0,0,[5,8],[1,2]), g(0,0,[1,2],[1,2]))])); expect(touchVertices(P)).toBe(1); });
test('circle tangent to a 45° line (RF5)', () => { const P = build(circleTangentToDiagonal()); expect(touchVertices(P)).toBe(1); expect(areaSum(P)).toBeCloseTo(90000, 6); });
test('circle strictly inside F is a hole with exact area', () => { const P = build(withStrokes(greyCube(), [arc('c', g(0,0,[5,6],[5,6]), g(0,0,[5,6],[29,30]))])); const holed = P.faces.find(f => f.holes.length === 1)!; expect(holed).toBeDefined(); const disk = P.faces.find(f => Math.abs(f.areaMm2 - Math.PI*1600) < 1e-6); expect(disk).toBeDefined(); });

// ---------------------------------------------------------------------------------------------
// Contract pins for Task 6 (torus gluing)

const lattices: [string, Geometry][] = [
  ['grey cube', greyCube()],
  ['triangle', { ...greyCube(), skeleton: tri(300) }],
  ['hexagon', { ...greyCube(), skeleton: hex(300) }],
  ['45° square', { ...greyCube(), skeleton: { ...sq(300, 300), rotationDeg: 45 } }],
  ['2×3 repeat', { ...greyCube(), repeat: [2, 3] }],
  ['six lines', sixLinesThroughCentre()],
  ['tangent circles', withStrokes(greyCube(), [arc('c', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[1,1]))])],
  ['diagonal tangency', circleTangentToDiagonal()],
  ['big arc (RF4)', withStrokes(greyCube(), [bigArc500()])],
  ['running bond', { ...greyCube(), skeleton: { ...sq(600, 300), drop: [1, 2] } }],
  ['planks', { ...greyCube(), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] }],
  ['poured', { ...greyCube(), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }, { stroke: 'sk.h.0.0', near: [0.5, 0] }] }],
];

const sideIntervals = (P: Planar, s: 'L' | 'R' | 'D' | 'U') => P.edges.filter(e => e.virtual === s).map(e => e.side!).sort((a, b) => a[0] - b[0]);

describe.each(lattices)('%s', (_, geom) => {
  let P: Planar, det: number;
  beforeAll(() => {
    const r = instantiate(geom);
    P = buildPlanar(r.domain, r.pieces);
    det = Math.abs(r.domain.A[0] * r.domain.B[1] - r.domain.A[1] * r.domain.B[0]);
  });

  test('area sum = |A×B|', () => expect(areaSum(P)).toBeCloseTo(det, 6));
  test('L/R and D/U virtual splits are identical, cover [0,1] and are contiguous', () => {
    for (const [a, b] of [['L', 'R'], ['D', 'U']] as const) {
      const x = sideIntervals(P, a), y = sideIntervals(P, b);
      expect(x).toEqual(y);
      expect(x[0][0]).toBe(0);
      expect(x[x.length - 1][1]).toBe(1);
      for (let i = 0; i + 1 < x.length; i++) expect(x[i][1]).toBe(x[i + 1][0]);
    }
  });
  test('half-edge structure is consistent', () => {
    expect(P.half).toHaveLength(2 * P.edges.length);
    expect(P.faceOfHalf).toHaveLength(P.half.length);
    P.half.forEach((h, i) => {
      const twin = P.half[i ^ 1];
      expect(h.edge).toBe(i >> 1);
      expect(twin.edge).toBe(h.edge);
      expect(P.half[h.next].origin).toBe(twin.origin); // next starts where h ends
      expect(P.half[h.next].cycle).toBe(h.cycle);
    });
  });
  test('every half-edge has a face except the one outer cycle around F', () => {
    const outer = P.half.filter((_, i) => P.faceOfHalf[i] < 0);
    expect(outer.every(h => P.edges[h.edge].virtual !== false)).toBe(true);
    expect(new Set(outer.map(h => h.cycle)).size).toBe(1);
    expect(outer).toHaveLength(P.edges.filter(e => e.virtual).length);
    P.faces.forEach(f => {
      expect(P.faceOfHalf[P.half.findIndex(h => h.cycle === f.outerCycle)]).toBe(f.id);
      for (const c of f.holeCycles) expect(P.faceOfHalf[P.half.findIndex(h => h.cycle === c)]).toBe(f.id);
    });
    // Planar faces may be genuinely small where a side slices a cusp; only positivity is structural.
    expect(P.faces.every(f => f.areaMm2 > 0)).toBe(true);
  });
  test('JSON-lossless', () => expect(JSON.parse(JSON.stringify(P))).toEqual(P));
});

describe('details', () => {
  test('grey cube: 9 vertices, 4 real + 8 virtual edges, 4 quarter faces', () => {
    const P = build(greyCube());
    expect(P.vertices).toHaveLength(9);
    expect(P.edges.filter(e => !e.virtual)).toHaveLength(4);
    expect(P.edges.filter(e => e.virtual)).toHaveLength(8);
    expect(P.faces).toHaveLength(4);
  });
  test('overlap ownership: lower strokeIndex owns, others in mergedFrom', () => {
    const P = build(withStrokes(greyCube(), [seg('half', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[0,1]))]));
    const merged = P.edges.filter(e => e.mergedFrom.length > 0);
    expect(merged.length).toBeGreaterThan(0);
    for (const e of merged) { expect(e.stroke).toBe('sk.h.0.0'); expect(e.mergedFrom).toEqual(['half']); }
    expect(P.edges.some(e => e.stroke === 'half')).toBe(false);
  });
  test('a stroke overlapping its own translate merges into nothing new', () => {
    const P = build(withStrokes(greyCube(), [seg('long', g(0,0,[0,1],[1,2]), g(2,0,[0,1],[1,2]))]));
    const longs = P.edges.filter(e => e.stroke === 'long');
    expect(longs).toHaveLength(2); // y = 150 across F, split once by the vertical joint
    expect(longs.every(e => e.mergedFrom.length === 0)).toBe(true);
  });
  test('co-circular full circles crossing F sides merge (RF1)', () => {
    const P = build(withStrokes(greyCube(), [
      arc('c1', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[5,6])),
      arc('c2', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[5,6])),
    ]));
    expect(P.edges.some(e => e.stroke === 'c2')).toBe(false);
    expect(P.edges.filter(e => e.stroke === 'c1').every(e => e.mergedFrom.join() === 'c2')).toBe(true);
    expect(P.faces.every(f => f.areaMm2 > 1)).toBe(true);
    expect(areaSum(P)).toBeCloseTo(90000, 6);
  });
  test('co-circular arcs with a two-interval overlap merge (RF1)', () => {
    // Circle (250,250) r = 40 strictly inside F. a: 0 → 270°, b: 180° → 450°; overlaps [180°,270°] and [0°,90°].
    const P = build(withStrokes(greyCube(), [
      { ...arc('a', g(0,0,[5,6],[5,6]), g(0,0,[29,30],[5,6])), from: g(0,0,[29,30],[5,6]), to: g(0,0,[5,6],[7,10]) },
      { ...arc('b', g(0,0,[5,6],[5,6]), g(0,0,[29,30],[5,6])), from: g(0,0,[7,10],[5,6]), to: g(0,0,[5,6],[29,30]) },
    ]));
    const arcs = P.edges.filter(e => !e.virtual && e.curve.kind === 'arc');
    expect(arcs).toHaveLength(4);
    expect(arcs.filter(e => e.stroke === 'a' && e.mergedFrom.join() === 'b')).toHaveLength(2);
    expect(arcs.filter(e => e.stroke === 'b' && e.mergedFrom.length === 0)).toHaveLength(1);
    expect(P.faces.find(f => Math.abs(f.areaMm2 - Math.PI * 1600) < 1e-6)).toBeDefined();
    expect(P.vertices.filter(v => v.loop)).toHaveLength(0);
    expect(areaSum(P)).toBeCloseTo(90000, 6);
  });
  test('closed loop: one loop vertex at the leftmost point, one self-loop edge', () => {
    const P = build(withStrokes(greyCube(), [arc('c', g(0,0,[5,6],[5,6]), g(0,0,[5,6],[29,30]))]));
    const loops = P.vertices.filter(v => v.loop);
    expect(loops).toHaveLength(1);
    expect(loops[0].p[0]).toBeCloseTo(210, 9);
    expect(loops[0].p[1]).toBeCloseTo(250, 9);
    const ce = P.edges.filter(e => e.stroke === 'c');
    expect(ce).toHaveLength(1);
    const c = ce[0].curve;
    expect(pointAt(c, c.kind === 'arc' ? c.t1 : 1)).toEqual(pointAt(c, c.kind === 'arc' ? c.t0 : 0));
  });
  test('two coincident full circles merge into one loop', () => {
    const P = build(withStrokes(greyCube(), [arc('a', g(0,0,[5,6],[5,6]), g(0,0,[5,6],[29,30])), arc('b', g(0,0,[5,6],[5,6]), g(0,0,[5,6],[29,30]))]));
    expect(P.edges.filter(e => !e.virtual && e.curve.kind === 'arc')).toHaveLength(1);
    expect(P.vertices.filter(v => v.loop)).toHaveLength(1);
  });
  test('pointInFace: disk vs holed face', () => {
    const P = build(withStrokes(greyCube(), [arc('c', g(0,0,[5,6],[5,6]), g(0,0,[5,6],[29,30]))]));
    const disk = P.faces.find(f => Math.abs(f.areaMm2 - Math.PI * 1600) < 1e-6)!;
    const holed = P.faces.find(f => f.holes.length === 1)!;
    expect(pointInFace(P, disk.id, [250, 250])).toBe(true);
    expect(pointInFace(P, holed.id, [250, 250])).toBe(false);
    expect(pointInFace(P, holed.id, [200, 200])).toBe(true);
    expect(pointInFace(P, disk.id, [200, 200])).toBe(false);
  });
  test('a dangling segment adds no face and zero area', () => {
    const P = build(withStrokes(greyCube(), [seg('stub', g(0,0,[2,3],[2,3]), g(0,0,[5,6],[5,6]))]));
    expect(P.faces).toHaveLength(4);
    expect(areaSum(P)).toBeCloseTo(90000, 6);
    expect(P.faces.some(f => f.holeCycles.length === 1)).toBe(true);
  });
  test.each([1e-12, -1e-12, 1e-9])('T-junction %s mm off the line welds into one vertex (RF2)', (off) => {
    // t runs from the x-snap of s1 (y = 75 + x/2) with the guide x = 200, i.e. (200,175), up to the
    // joint; its start is then pushed off s1 by `off` (overshooting or falling short).
    const r = instantiate(withStrokes(greyCube(), [
      seg('s1', g(0,0,[0,1],[1,4]), g(0,0,[1,1],[3,4])),
      { ...seg('gv', g(0,0,[2,3],[0,1]), g(0,0,[2,3],[1,1])), guide: true },
      seg('t', xs('s1', 'gv', [2/3, 175/300]), g(0,0,[2,3],[1,1])),
    ]));
    const t = r.pieces.find(p => p.stroke === 't')!;
    if (t.curve.kind !== 'seg') throw new Error('t is a segment');
    expect(t.curve.a).toEqual([200, 175]);
    t.curve.a = [200, 175 - off];
    const P = buildPlanar(r.domain, r.pieces);
    const near = P.vertices.map((v, i) => [v, i] as const).filter(([v]) => Math.hypot(v.p[0] - 200, v.p[1] - 175) < 1e-3);
    expect(near).toHaveLength(1);
    expect(P.half.filter(h => h.origin === near[0][1])).toHaveLength(3);
    expect(P.faces.every(f => f.areaMm2 > 1)).toBe(true);
    expect(P.faceOfHalf.filter((f, i) => f === P.faceOfHalf[i ^ 1] && !P.edges[i >> 1].virtual)).toHaveLength(0); // no dangling gaps
    expect(areaSum(P)).toBeCloseTo(90000, 6);
  });
  test('tangency rotation order: externally tangent circles give the exact disk face (RF5)', () => {
    // c2 (187.5,150) r = 37.5 lies strictly inside F and touches c1 (112.5,150) at (150,150).
    const P = build(withStrokes(greyCube(), [arc('c1', g(0,0,[3,8],[1,2]), g(0,0,[1,2],[1,2])), arc('c2', g(0,0,[5,8],[1,2]), g(0,0,[1,2],[1,2]))]));
    const disk = P.faces.filter(f => Math.abs(f.areaMm2 - Math.PI * 37.5 ** 2) < 1e-6);
    expect(disk).toHaveLength(1);
    expect(pointInFace(P, disk[0].id, [187.5, 150])).toBe(true);
    expect(P.faces.every(f => f.areaMm2 > 0)).toBe(true);
  });
  test('tangency rotation order: internally tangent circles give disk + crescent (RF5)', () => {
    // (250,250) r = 40 and (260,250) r = 30, touching inside at (290,250), both strictly inside F.
    const P = build(withStrokes(greyCube(), [arc('big', g(0,0,[5,6],[5,6]), g(0,0,[29,30],[5,6])), arc('small', g(0,0,[13,15],[5,6]), g(0,0,[29,30],[5,6]))]));
    expect(touchVertices(P)).toBe(1);
    const areas = P.faces.map(f => f.areaMm2);
    expect(areas.filter(a => Math.abs(a - Math.PI * 900) < 1e-6)).toHaveLength(1);
    expect(areas.filter(a => Math.abs(a - Math.PI * 700) < 1e-6)).toHaveLength(1);
    expect(P.vertices.filter(v => v.loop)).toHaveLength(0);
    expect(areaSum(P)).toBeCloseTo(90000, 6);
  });
  test.each([
    ['0.01', [17701, 30000], [20701, 30000]],
    ['0.001', [177001, 300000], [207001, 300000]],
  ] as const)('hole %s mm inside a convex arc goes to its exact container, not the flattened one', (_, cu, ru) => {
    // Island: circle (207,190) r = 60 cut by a chord at y = 230 (x-snaps with a guide line). Inside its
    // lower part, a circle r = 30 whose leftmost point is δ right of the big circle's leftmost point,
    // i.e. within flatMm (0.03 mm) of the big arc, where flattened chords cut inside the arc.
    const P = build(withStrokes(greyCube(), [
      arc('big', g(0,0,[69,100],[19,30]), g(0,0,[89,100],[19,30])),
      { ...seg('hl', g(0,0,[0,1],[23,30]), g(0,0,[1,1],[23,30])), guide: true },
      seg('ch', xs('big', 'hl', [(207 - 44.72) / 300, 23 / 30]), xs('big', 'hl', [(207 + 44.72) / 300, 23 / 30])),
      arc('in', g(0,0,[cu[0], cu[1]],[19,30]), g(0,0,[ru[0], ru[1]],[19,30])),
    ]));
    const lower = Math.PI * 3600 - (3600 * Math.acos(40 / 60) - 40 * Math.sqrt(2000));
    const upper = Math.PI * 3600 - lower;
    const inner = P.faces.filter(f => Math.abs(f.areaMm2 - Math.PI * 900) < 1e-6);
    expect(inner).toHaveLength(1);
    const container = P.faces.find(f => f.holes.length === 1 && Math.abs(f.areaMm2 - (lower - Math.PI * 900)) < 1e-6);
    expect(container).toBeDefined();
    expect(P.faces.filter(f => Math.abs(f.areaMm2 - upper) < 1e-6)).toHaveLength(1);
    const quadrant = P.faces.find(f => pointInFace(P, f.id, [130, 100]))!;
    expect(quadrant.holes).toHaveLength(1); // only the island's outline
    expect(P.faces.filter(f => f.id !== container!.id).every(f => !f.holeCycles.some(c => P.half.find(h => h.cycle === c && P.edges[h.edge].stroke === 'in')))).toBe(true);
    expect(areaSum(P)).toBeCloseTo(90000, 6);
  });
  test('deterministic', () => expect(build(sixLinesThroughCentre())).toEqual(build(sixLinesThroughCentre())));
});
