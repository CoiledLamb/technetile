import { describe, expect, test } from 'vitest';
import { classify, type Classified } from '../../src/kernel/classes';
import { isSliver } from '../../src/kernel/guards';
import { varietyHash } from '../../src/kernel/hash';
import { locateFace, type TorusFace } from '../../src/kernel/torus';
import type { Geometry, Rat, Vec2 } from '../../src/kernel/types';
import {
  arc, C, centreTriangle, circleInTile, circleOnly, diamondPlusOneMidline, full, g, greyCube, H, hex, hexagon, line, oblong, planks, poured,
  runningBond, seg, sixLinesThroughCentre, sq, square, T, tiled, tri, triangleGeom, withStrokes,
} from './helpers';

// ---------------------------------------------------------------------------------------------
// Brief tests

test('grey cube symmetry', () => { const c = C(greyCube()); expect(c.rotationOrder).toBe(4); expect(c.reflection).toBe('mirror'); expect(new Set(c.faceClass).size).toBe(1); });
test('2×1 repeat keeps full symmetry', () => expect(C({ ...greyCube(), repeat:[2,1] }).rotationOrder).toBe(4));
test('triangle 2×1 keeps 6-fold', () => expect(C({ ...triangleGeom(200), repeat:[2,1] }).rotationOrder).toBe(6));
test('running bond symmetry', () => expect(C(runningBond()).rotationOrder).toBe(2));
test('hexagon symmetry', () => expect(C(hexagon(100)).rotationOrder).toBe(6));
test('no false 4-fold from a symmetric midpoint', () => expect(C(diamondPlusOneMidline()).rotationOrder).toBe(2));
test('centre triangle: 2 classes, mirror, no rotation', () => { const c = C(centreTriangle()); expect(new Set(c.faceClass).size).toBe(2); expect(c.reflection).toBe('mirror'); expect(c.rotationOrder).toBe(1); });
test('endless planks and poured classify without NaN', () => { for (const geom of [planks(), poured(), circleOnly()]) { const c = C(geom); expect(JSON.stringify(c)).not.toMatch(/null|NaN|Infinity/); } expect(C(poured()).poured).toBe(true); });
test('groove joins faces into one physical piece', () => { const c = C({ ...greyCube(), repeat:[2,1], roles:[{ at:{ stroke:'sk.v.1.0', near:[1,0.5] }, role:'groove' }] }); expect(c.physicalPieces).toHaveLength(1); expect(c.physicalPieces[0].faces).toHaveLength(2); });
test('groove on 1×1 makes the physical piece wrap', () => expect(C({ ...greyCube(), roles:[{ at:{ stroke:'sk.v.0.0', near:[0,0.5] }, role:'groove' }] }).physicalPieces[0].wraps).toHaveLength(1));
test('role on unknown stroke → notice', () => expect(C({ ...greyCube(), roles:[{ at:{ stroke:'nope', near:[0,0] }, role:'inlay' }] }).notices[0]).toMatch(/^role 0:/));
test('hash ignores repeat size, including asymmetric repeats', () => { expect(H({ ...greyCube(), repeat:[2,2] })).toBe(H(greyCube())); expect(H({ ...greyCube(), repeat:[2,1] })).toBe(H(greyCube())); });
test('hash ignores scale', () => expect(H(square(600))).toBe(H(square(300))));
test('hash: diamond equals square', () => expect(H({ ...greyCube(), skeleton:{ ...greyCube().skeleton, rotationDeg:45 } })).toBe(H(greyCube())));
test('hash separates stack and running bond', () => expect(H(runningBond())).not.toBe(H(oblong(600,300))));
test('isSliver thresholds', () => { expect(isSliver({ minAngleDeg:14.9, minWidthMm:100 } as TorusFace)).toBe(true); expect(isSliver({ minAngleDeg:45, minWidthMm:19.9 } as TorusFace)).toBe(true); expect(isSliver({ minAngleDeg:45, minWidthMm:20 } as TorusFace)).toBe(false); });
test('a 35 mm square mosaic is not a sliver', () => expect(T(square(35)).faces.some(isSliver)).toBe(false));

// ---------------------------------------------------------------------------------------------
// What the variety gate relies on

/** A chiral drawing: one segment from the cell corner to the middle of the far side. */
const corner = (s = sq(300, 300)): Geometry => withStrokes({ ...greyCube(), skeleton: s }, [seg('s', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 2]))]);
/** Its mirror image in x. */
const cornerMirror = (): Geometry => withStrokes(greyCube(), [seg('s', g(0, 0, [1, 1], [0, 1]), g(0, 0, [0, 1], [1, 2]))]);
/** Triangle lattice: a circle round each up-triangle's centroid plus a stub, chiral. */
const triDrawing = (s: number, rot: 0 | 30 = 0): Geometry => withStrokes({ ...greyCube(), skeleton: { ...tri(s), rotationDeg: rot } }, [
  arc('c', g(0, 0, [1, 3], [1, 3]), g(0, 0, [1, 2], [1, 4])),
  seg('k', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 4], [1, 4])),
]);
/** Hexagon lattice: a stub from a vertex towards the hexagon centre. */
const hexDrawing = (s: number, rot: 0 | 30 = 0): Geometry => withStrokes({ ...greyCube(), skeleton: { ...hex(s), rotationDeg: rot } }, [
  seg('k', g(0, 0, [1, 3], [1, 3]), g(0, 0, [1, 6], [1, 6])),
]);
/** 2×2 basketweave of half tiles: cells (0,0),(1,1) split vertically, (1,0),(0,1) horizontally. */
const basketweave = (): Geometry => withStrokes({ ...greyCube(), repeat: [2, 2] }, [
  seg('a', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1])),
  seg('b', g(1, 1, [1, 2], [0, 1]), g(1, 1, [1, 2], [1, 1])),
  seg('c', g(1, 0, [0, 1], [1, 2]), g(1, 0, [1, 1], [1, 2])),
  seg('d', g(0, 1, [0, 1], [1, 2]), g(0, 1, [1, 1], [1, 2])),
]);
/** Every cell split vertically: a stack of half tiles. */
const halves = (): Geometry => withStrokes(greyCube(), [seg('a', g(0, 0, [1, 2], [0, 1]), g(0, 0, [1, 2], [1, 1]))]);

describe('hash invariance', () => {
  test.each([
    ['square + corner cut', corner()],
    ['circle in tile', circleInTile(75)],
    ['triangle drawing', triDrawing(200)],
    ['hexagon drawing', hexDrawing(100)],
    ['running bond', runningBond()],
    ['planks with a hole', { ...circleInTile(75), erasures: planks().erasures }],
  ])('%s: 2×2 and 2×1 repeats of the drawing hash the same', (_, geom) => {
    const h = H(geom);
    expect(H(tiled(geom, [2, 2]))).toBe(h);
    expect(H(tiled(geom, [2, 1]))).toBe(h);
    expect(H(tiled(geom, [1, 3]))).toBe(h);
  });
  test('mirror image hashes the same', () => {
    expect(C(corner()).reflection).toBe('none');
    expect(H(cornerMirror())).toBe(H(corner()));
  });
  test('rotated 30° triangle and hexagon equal unrotated', () => {
    expect(H(triDrawing(200, 30))).toBe(H(triDrawing(200)));
    expect(H(hexDrawing(100, 30))).toBe(H(hexDrawing(100)));
    expect(H({ ...triangleGeom(200), skeleton: { ...tri(200), rotationDeg: 30 } })).toBe(H(triangleGeom(200)));
  });
  test('planks hash the same on every lattice, orientation and repeat', () => {
    const h = H(planks());
    expect(H({ ...planks(), skeleton: { ...sq(300, 300), rotationDeg: 45 } })).toBe(h);
    expect(H({ ...planks(), skeleton: sq(600, 300) })).toBe(h);
    expect(H({ ...greyCube(), repeat: [2, 1], erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }, { stroke: 'sk.v.1.0', near: [1, 0.5] }] })).toBe(h);
    expect(H({ ...triangleGeom(200), erasures: [{ stroke: 'sk.b.0.0', near: [0, 0.5] }, { stroke: 'sk.c.0.0', near: [0.5, 0.5] }] })).toBe(h);
    // equally spaced at half the spacing, and diagonal lines on a poured square: the same up to scale
    // (the joint is cut where the new line crosses it: erase both spans)
    const lines = (v: Rat): Geometry => ({ ...withStrokes(greyCube(), [line('m', g(0, 0, [0, 1], v), g(0, 0, [1, 1], v))]), erasures: [{ stroke: 'sk.v.0.0', near: [0, v[0] / v[1] / 2] }, { stroke: 'sk.v.0.0', near: [0, (1 + v[0] / v[1]) / 2] }] });
    expect(H(lines([1, 2]))).toBe(h);
    expect(H(withStrokes(poured(), [line('d', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 1]))]))).toBe(h);
    // unequal spacing is another structure
    expect(C(lines([1, 3])).notices).toEqual([]);
    expect(H(lines([1, 3]))).not.toBe(h);
    expect(T(lines([1, 3])).edges.every(e => e.closed)).toBe(true);
  });
  test('area ratios exactly at a rounding half (31/32) hash the same on every repeat', () => {
    const geom: Geometry = { ...withStrokes(greyCube(), [seg('s', g(0, 0, [1, 4], [0, 1]), g(0, 0, [0, 1], [1, 4]))]), erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5] }] };
    expect(H(tiled(geom, [2, 1]))).toBe(H(geom));
    expect(H(tiled(geom, [3, 2]))).toBe(H(geom));
  });
  test('structurally different patterns hash differently', () => {
    const hs = [greyCube(), runningBond(), triangleGeom(200), hexagon(100), basketweave(), halves(), corner(), circleInTile(75), circleInTile(100), centreTriangle(), planks(), poured(), sixLinesThroughCentre()].map(H);
    expect(new Set(hs).size).toBe(hs.length);
    expect(hs.every(h => /^[0-9a-f]{8}$/.test(h))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Symmetry, lattice and classes

const det = (u: Vec2, v: Vec2) => Math.abs(u[0] * v[1] - u[1] * v[0]);

describe('symmetry details', () => {
  test('translation lattice is detected, not assumed', () => {
    expect(det(...C({ ...greyCube(), repeat: [2, 2] }).translationBasis)).toBeCloseTo(90000, 6);
    expect(det(...C(tiled(circleInTile(75), [2, 1])).translationBasis)).toBeCloseTo(90000, 6);
    // the circle only in the first of two cells: the period is the lattice
    expect(det(...C({ ...circleInTile(75), repeat: [2, 1] }).translationBasis)).toBeCloseTo(180000, 6);
  });
  test('1×2 repeat of the grey cube keeps 4-fold (L·period ∉ period lattice)', () => {
    const c = C({ ...greyCube(), repeat: [1, 2] });
    expect(c.rotationOrder).toBe(4);
    expect(new Set(c.faceClass).size).toBe(1);
    expect(new Set(c.edgeClass).size).toBe(1);
  });
  test('triangle: one face class for both orientations, D6', () => {
    const c = C(triangleGeom(200));
    expect(new Set(c.faceClass).size).toBe(1);
    expect(c.symmetries).toHaveLength(12);
    expect(c.reflection).toBe('mirror');
  });
  test('running bond: rectangle point group of a square lattice', () => {
    const c = C(runningBond());
    expect(c.symmetries).toHaveLength(4);
    expect(c.reflection).toBe('mirror');
  });
  test('glide only: rows of a chiral cut alternating with its mirror image', () => {
    // row 0: corner → far-side middle; row 1: its mirror image. x ↦ 300 − x, y ↦ y + 300 is a
    // glide; no reflection is pure and nothing rotates.
    const pg = withStrokes({ ...greyCube(), repeat: [1, 2] }, [
      seg('s', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 1], [1, 2])),
      seg('m', g(0, 1, [1, 1], [0, 1]), g(0, 1, [0, 1], [1, 2])),
    ]);
    const c = C(pg);
    expect(c.reflection).toBe('glide');
    expect(c.rotationOrder).toBe(1);
    expect(c.symmetries).toHaveLength(2);
    expect(new Set(c.faceClass).size).toBe(2);
    expect(H(pg)).not.toBe(H(corner()));
  });
  test('circle only: arc-centre anchors, square lattice, D4', () => {
    const c = C(circleOnly());
    expect(c.poured).toBe(false);
    expect(c.rotationOrder).toBe(4);
    expect(c.reflection).toBe('mirror');
    expect(new Set(c.faceClass).size).toBe(2);
  });
  test('poured: full lattice point group, period basis, one class', () => {
    const c = C(poured());
    expect(c.symmetries).toHaveLength(8);
    expect(c.rotationOrder).toBe(4);
    expect(c.reflection).toBe('mirror');
    expect(det(...c.translationBasis)).toBeCloseTo(90000, 6);
    expect(c.faceClass).toEqual([0]);
    expect(H(poured())).toBe(H({ ...triangleGeom(200), erasures: [{ stroke: 'sk.a.0.0', near: [0.5, 0] }, { stroke: 'sk.b.0.0', near: [0, 0.5] }, { stroke: 'sk.c.0.0', near: [0.5, 0.5] }] }));
  });
  test('planks: rotation 2, mirror, one face class', () => {
    const c = C(planks());
    expect(c.rotationOrder).toBe(2);
    expect(c.reflection).toBe('mirror');
    expect(new Set(c.faceClass).size).toBe(1);
  });
  test('symmetries are isometries; identity first; classes closed under every symmetry (by locateFace)', () => {
    for (const geom of sweep) {
      const { domain, P, t } = full(geom);
      const c = classify(geom, domain, P, t);
      const gens = [...c.symmetries, ...c.translationBasis.map(v => ({ linear: [1, 0, 0, 1], t: v }))];
      for (const f of t.faces) {
        for (const s of gens) {
          const [a, b, cc, d] = s.linear, p = f.interiorPoint;
          const k = locateFace(domain, P, t, [a * p[0] + b * p[1] + s.t[0], cc * p[0] + d * p[1] + s.t[1]]);
          expect(c.faceClass[k]).toBe(c.faceClass[f.id]);
        }
      }
      expect(c.symmetries[0]).toEqual({ linear: [1, 0, 0, 1], t: [0, 0] });
      for (const s of c.symmetries) {
        const [a, b, cc, d] = s.linear;
        expect(a * a + cc * cc).toBeCloseTo(1, 9);
        expect(a * b + cc * d).toBeCloseTo(0, 9);
      }
      expect(c.edgeClass).toHaveLength(T(geom).edges.length);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Robustness sweep

const sweep: Geometry[] = [
  greyCube(), { ...greyCube(), repeat: [2, 2] }, triangleGeom(300), hexagon(300), { ...greyCube(), skeleton: { ...sq(300, 300), rotationDeg: 45 } },
  { ...triangleGeom(200), skeleton: { ...tri(200), rotationDeg: 30 }, repeat: [2, 1] }, runningBond(), centreTriangle(), sixLinesThroughCentre(),
  circleInTile(75), planks(), poured(), circleOnly(), diamondPlusOneMidline(), basketweave(), corner(), triDrawing(200), hexDrawing(100),
  withStrokes(greyCube(), [line('d', g(0, 0, [1, 4], [0, 1]), g(0, 0, [5, 4], [1, 1]))]),
  withStrokes(greyCube(), [seg('stub', g(0, 0, [0, 1], [1, 2]), g(0, 0, [1, 4], [1, 2]))]),
  withStrokes(greyCube(), [seg('float', g(0, 0, [2, 3], [2, 3]), g(0, 0, [5, 6], [5, 6]))]),
  { ...greyCube(), skeleton: { ...sq(300, 300), drop: [1, 3] } },
  { ...greyCube(), skeleton: { ...sq(300, 300), intervals: { x: [2, 3] } } },
];

describe('sweep', () => {
  test.each(sweep.map((geom, i) => [i, geom] as const))('#%i: JSON-lossless, identity accepted, classes consistent', (_, geom) => {
    const { domain, P, t } = full(geom);
    const c: Classified = classify(geom, domain, P, t);
    expect(JSON.stringify(c)).not.toMatch(/null|NaN|Infinity/);
    expect(c.notices).toEqual([]);
    expect(c.faceClass).toHaveLength(t.faces.length);
    expect(c.edgeRoles.every(r => r === 'joint')).toBe(true);
    // congruent faces share area, perimeter and hole count
    for (let i = 0; i < t.faces.length; i++) {
      for (let j = 0; j < t.faces.length; j++) {
        if (c.faceClass[i] !== c.faceClass[j]) continue;
        expect(t.faces[i].areaMm2).toBeCloseTo(t.faces[j].areaMm2, 6);
        expect(t.faces[i].holeCount).toBe(t.faces[j].holeCount);
      }
    }
    // physical pieces partition the faces
    expect(c.physicalPieces.flatMap(p => p.faces).sort((a, b) => a - b)).toEqual(t.faces.map(f => f.id));
    expect(typeof varietyHash(t, c)).toBe('string');
  });
});

describe('roles', () => {
  test('later roles override earlier ones; inlay on one edge', () => {
    const c = C({ ...greyCube(), roles: [{ at: { stroke: 'sk.h.0.0', near: [0.5, 0] }, role: 'groove' }, { at: { stroke: 'sk.h.0.0', near: [0.5, 1] }, role: 'inlay' }] });
    expect(c.edgeRoles.filter(r => r === 'inlay')).toHaveLength(1);
    expect(c.edgeRoles.filter(r => r === 'groove')).toHaveLength(0);
    expect(c.notices).toEqual([]);
  });
  test('role far from its stroke → notice', () => expect(C({ ...greyCube(), roles: [{ at: { stroke: 'sk.v.0.0', near: [0.5, 0.5] }, role: 'groove' }] }).notices).toEqual(['role 0: no edge near [0.5, 0.5] on sk.v.0.0']));
  test('grooving both joints of a 2×1 gives one piece wrapping twice', () => {
    const c = C({ ...greyCube(), repeat: [2, 1], roles: [{ at: { stroke: 'sk.v.1.0', near: [1, 0.5] }, role: 'groove' }, { at: { stroke: 'sk.h.0.0', near: [0.5, 0] }, role: 'groove' }] });
    expect(c.physicalPieces).toHaveLength(1);
    expect(c.physicalPieces[0].wraps).toEqual([[0, 1]]);
    expect(c.physicalPieces[0].principalAxisRad).toBeCloseTo(Math.PI / 2, 12);
  });
  test('two faces grooved into a 2:1 piece: axis along the long side', () => {
    const c = C({ ...greyCube(), repeat: [2, 1], roles: [{ at: { stroke: 'sk.v.1.0', near: [1, 0.5] }, role: 'groove' }] });
    expect(c.physicalPieces[0].wraps).toEqual([]);
    expect(Math.abs(c.physicalPieces[0].principalAxisRad)).toBeLessThan(1e-9);
  });
});

test('timing: classify stays a small fraction of a build', () => {
  const geoms = [greyCube(), { ...greyCube(), repeat: [4, 4] as [number, number] }, sixLinesThroughCentre(), tiled(triDrawing(200), [2, 2]), basketweave(), circleInTile(75)];
  const built = geoms.map(geom => ({ geom, ...full(geom) }));
  const ms: number[] = [];
  for (const b of built) {
    for (let k = 0; k < 3; k++) classify(b.geom, b.domain, b.P, b.t); // warm-up
    const t0 = performance.now();
    for (let k = 0; k < 20; k++) classify(b.geom, b.domain, b.P, b.t);
    ms.push((performance.now() - t0) / 20);
  }
  console.log('classify ms:', ms.map(x => x.toFixed(3)).join(' '));
  expect(Math.max(...ms)).toBeLessThan(25);
});
