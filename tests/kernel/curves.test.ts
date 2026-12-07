import { expect, test } from 'vitest';
import {
  bbox, closestParam, flatten, greenArea, intersect, length, overlap, pointAt, signedCurvature, split,
  tangentAt, translate,
} from '../../src/kernel/curves';
import type { Arc, Curve, Seg } from '../../src/kernel/curves';
import type { Vec2 } from '../../src/kernel/types';

const S = (a: Vec2, b: Vec2): Seg => ({ kind: 'seg', a, b });
const A = (c: Vec2, r: number, t0: number, t1: number): Arc => ({ kind: 'arc', c, r, t0, t1 });
const C = (c: Vec2, r: number): Arc => A(c, r, 0, 2 * Math.PI);
const mid = (p: Vec2, q: Vec2): Vec2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
const PI = Math.PI;
const expectIntervals = (got: [number, number][], want: [number, number][]) => {
  expect(got).toHaveLength(want.length);
  got.forEach((g, i) => { expect(g[0]).toBeCloseTo(want[i][0], 12); expect(g[1]).toBeCloseTo(want[i][1], 12); });
};

// ---- brief tests ----
test('perpendicular segments', () => expect(intersect(S([0,150],[300,150]), S([150,0],[150,300]), 1e-6)[0].pt).toEqual([150,150]));
test('parallel → none', () => expect(intersect(S([0,0],[300,0]), S([0,10],[300,10]), 1e-6)).toEqual([]));
test('endpoint touch', () => expect(intersect(S([0,0],[100,0]), S([100,0],[100,100]), 1e-6)).toHaveLength(1));
test('float-noisy T-junction still hits (RF2)', () => expect(intersect(S([0,0],[300,300]), S([150,150+1e-12],[0,300]), 1e-6)).toHaveLength(1));
test('collinear overlap', () => expect(overlap(S([0,0],[200,0]), S([100,0],[300,0]), 1e-6)).toEqual([{ p:[0.5,1], q:[0,0.5] }]));
test('co-circular arcs with two overlap intervals (RF1)', () => expect(overlap(A([0,0],100,0,1.5*Math.PI), A([0,0],100,Math.PI,2.5*Math.PI), 1e-6)).toHaveLength(2));
test('segment through circle', () => expect(intersect(S([-200,0],[200,0]), C([0,0],100), 1e-6)).toHaveLength(2));
test('tangent line, axis-aligned', () => expect(intersect(S([-200,100],[200,100]), C([0,0],100), 1e-6)).toHaveLength(1));
test('tangent line, 45° (RF5)', () => { const d = 100/Math.SQRT2; expect(intersect(S([d-200,d+200],[d+200,d-200]), C([0,0],100), 1e-6)).toHaveLength(1); });
test('two circles', () => expect(intersect(C([0,0],100), C([100,0],100), 1e-6)).toHaveLength(2));
test('tangent circles', () => expect(intersect(C([0,0],100), C([200,0],100), 1e-6)).toHaveLength(1));
test('concentric', () => expect(intersect(C([0,0],100), C([0,0],50), 1e-6)).toEqual([]));
test('greenArea of a full circle is exact', () => expect(greenArea(C([10,20],75), false)).toBeCloseTo(Math.PI*75*75, 9));
test('flatten error bound', () => { const pts = flatten(C([0,0],100), 0.01); for (let k=0;k<pts.length-1;k++){ const m=mid(pts[k],pts[k+1]); expect(100-Math.hypot(...m)).toBeLessThan(0.0101); } });

// ---- behaviour later tasks rely on ----
test('hit params: perpendicular crossing is exact in both spaces', () => {
  expect(intersect(S([0,150],[300,150]), S([150,0],[150,300]), 1e-6)).toEqual([{ pt:[150,150], tp:0.5, tq:0.5 }]);
});
test('endpoint touch reports exact endpoint params', () => {
  expect(intersect(S([0,0],[100,0]), S([100,0],[100,100]), 1e-6)).toEqual([{ pt:[100,0], tp:1, tq:0 }]);
});
test('T-junction param on the stem is clamped to its endpoint', () => {
  const [h] = intersect(S([0,0],[300,300]), S([150,150+1e-12],[0,300]), 1e-6);
  expect(h.tq).toBe(0);
  expect(h.tp).toBeCloseTo(0.5, 12);
});
test('segment endpoint 1e-12 short of a line still hits, clamped', () => {
  const [h, ...rest] = intersect(S([0,0],[300,0]), S([100,50],[100,1e-12]), 1e-6);
  expect(rest).toEqual([]);
  expect(h.tq).toBe(1);
  expect(h.tp).toBeCloseTo(1/3, 12);
});
test('intersect excludes the overlap (endpoints included) of collinear segments', () => {
  expect(intersect(S([0,0],[200,0]), S([100,0],[300,0]), 1e-6)).toEqual([]);
});
test('anti-parallel overlap gives q interval [hi, lo]', () => {
  expect(overlap(S([0,0],[200,0]), S([300,0],[100,0]), 1e-6)).toEqual([{ p:[0.5,1], q:[1,0.5] }]);
});
test('collinear end-to-end segments touch (hit, no overlap)', () => {
  const p = S([0,0],[100,0]), q = S([100,0],[200,0]);
  expect(overlap(p, q, 1e-6)).toEqual([]);
  expect(intersect(p, q, 1e-6)).toEqual([{ pt:[100,0], tp:1, tq:0 }]);
});
test('float-noisy collinear overlap is still an overlap', () => {
  const o = overlap(S([0,0],[300,0]), S([150,1e-12],[600,-1e-12]), 1e-6);
  expect(o).toHaveLength(1);
  expect(o[0].p).toEqual([0.5, 1]);
  expect(o[0].q[0]).toBe(0);
});
test('two-interval co-circular overlap: values', () => {
  const o = overlap(A([0,0],100,0,1.5*PI), A([0,0],100,PI,2.5*PI), 1e-6);
  expectIntervals(o.map(k => k.p), [[0, 0.5*PI], [PI, 1.5*PI]]);
  expectIntervals(o.map(k => k.q), [[2*PI, 2.5*PI], [PI, 1.5*PI]]);
  expect(intersect(A([0,0],100,0,1.5*PI), A([0,0],100,PI,2.5*PI), 1e-6)).toEqual([]);
});
test('co-circular overlap plus a separate touch', () => {
  const p = A([0,0],100,0,1.5*PI), q = A([0,0],100,1.5*PI,2.5*PI);
  const o = overlap(p, q, 1e-6);
  expect(o).toHaveLength(1);
  expectIntervals([o[0].p, o[0].q], [[0, 0.5*PI], [2*PI, 2.5*PI]]);
  const hits = intersect(p, q, 1e-6);
  expect(hits).toHaveLength(1);
  expect(hits[0].tp).toBe(1.5*PI);
  expect(hits[0].tq).toBe(1.5*PI);
});
test('co-circular arcs meeting end to end touch once', () => {
  const p = A([0,0],100,0,0.5*PI), q = A([0,0],100,0.5*PI,PI);
  expect(overlap(p, q, 1e-6)).toEqual([]);
  expect(intersect(p, q, 1e-6)).toEqual([{ pt: pointAt(p, 0.5*PI), tp:0.5*PI, tq:0.5*PI }]);
});
test('identical full circles overlap entirely, no hits', () => {
  expect(overlap(C([0,0],100), C([0,0],100), 1e-6)).toEqual([{ p:[0, 2*PI], q:[0, 2*PI] }]);
  expect(intersect(C([0,0],100), C([0,0],100), 1e-6)).toEqual([]);
});
test('segment and arc never overlap', () => expect(overlap(S([-200,0],[200,0]), C([0,0],100), 1e-6)).toEqual([]));
test('arc hits are mapped into the arc window (t0 < 0, t1 > 2π)', () => {
  const s = S([-200,0],[200,0]);
  const h1 = intersect(s, A([0,0],100,-0.5*PI,0.5*PI), 1e-6);
  expect(h1).toHaveLength(1);
  expect(h1[0].tq).toBe(0);
  expect(h1[0].tp).toBeCloseTo(0.75, 12);
  const h2 = intersect(s, A([0,0],100,PI,2.5*PI), 1e-6);
  expect(h2.map(h => h.tq)).toEqual([PI, 2*PI]);
});
test('intersect(q,p) swaps params of intersect(p,q)', () => {
  const s = S([-200,50],[200,50]), c = C([0,0],100);
  const pq = intersect(s, c, 1e-6), qp = intersect(c, s, 1e-6);
  expect(qp.map(h => [h.tq, h.tp]).sort()).toEqual(pq.map(h => [h.tp, h.tq]).sort());
});
test('full circle reports a hit at its seam once', () => {
  const hits = intersect(S([0,0],[200,0]), C([0,0],100), 1e-6);
  expect(hits).toHaveLength(1);
  expect([0, 2*PI]).toContain(hits[0].tq);
});
test('segment ending 1e-12 inside a circle still hits at its endpoint', () => {
  const hits = intersect(S([0,0],[100-1e-12,0]), C([0,0],100), 1e-6);
  expect(hits).toHaveLength(1);
  expect(hits[0].tp).toBe(1);
});
test('arc endpoint 1e-12 off a segment hits, clamped to the arc end', () => {
  const hits = intersect(S([-200,1e-12],[200,1e-12]), A([0,0],100,0,0.5*PI), 1e-6);
  expect(hits).toHaveLength(1);
  expect(hits[0].tq).toBe(0);
});
test('tangent circles, internal', () => expect(intersect(C([0,0],100), C([50,0],50), 1e-6)).toHaveLength(1));
test('tangency hit point lies on both curves within tol', () => {
  const d = 100/Math.SQRT2, s = S([d-200,d+200],[d+200,d-200]), c = C([0,0],100);
  const [h] = intersect(s, c, 1e-6);
  expect(closestParam(s, h.pt).dist).toBeLessThan(1e-6);
  expect(closestParam(c, h.pt).dist).toBeLessThan(1e-6);
  expect(h.tq).toBeCloseTo(0.25*PI, 6);
});
test('circle–circle hits lie on both circles', () => {
  const hits = intersect(C([0,0],100), C([100,30],80), 1e-6);
  expect(hits).toHaveLength(2);
  for (const h of hits) {
    expect(Math.abs(Math.hypot(...h.pt) - 100)).toBeLessThan(1e-9);
    expect(Math.abs(Math.hypot(h.pt[0]-100, h.pt[1]-30) - 80)).toBeLessThan(1e-9);
  }
});
test('hits sorted by tp', () => {
  const hits = intersect(S([-200,10],[200,10]), C([0,0],100), 1e-6);
  expect(hits[0].tp).toBeLessThan(hits[1].tp);
});

test('pointAt / length / translate', () => {
  expect(pointAt(S([0,0],[10,20]), 0.5)).toEqual([5,10]);
  expect(pointAt(S([0,0],[10,20]), 1)).toEqual([10,20]);
  expect(pointAt(C([0,0],10), 2*PI)).toEqual(pointAt(C([0,0],10), 0));
  expect(length(S([0,0],[3,4]))).toBe(5);
  expect(length(A([0,0],10,0,PI))).toBeCloseTo(10*PI, 12);
  expect(translate(S([0,0],[3,4]), [1,1])).toEqual(S([1,1],[4,5]));
  expect(translate(A([0,0],10,0,1), [1,2])).toEqual(A([1,2],10,0,1));
});
test('tangentAt, reversed flips', () => {
  expect(tangentAt(S([0,0],[0,5]), 0.3)).toEqual([0,1]);
  const sr = tangentAt(S([0,0],[0,5]), 0.3, true);
  expect(sr[0]).toBeCloseTo(0, 15); expect(sr[1]).toBe(-1);
  const t = tangentAt(A([0,0],10,0,PI), 0);
  expect(t[0]).toBeCloseTo(0, 15); expect(t[1]).toBe(1);
  const tr = tangentAt(A([0,0],10,0,PI), 0, true);
  expect(tr[1]).toBe(-1);
});
test('signedCurvature', () => {
  expect(signedCurvature(S([0,0],[1,0]))).toBe(0);
  expect(signedCurvature(A([0,0],4,0,1))).toBe(0.25);
  expect(signedCurvature(A([0,0],4,0,1), true)).toBe(-0.25);
});
test('split: ignores duplicates and ends, pieces chain exactly', () => {
  const s = S([0,0],[100,0]);
  const parts = split(s, [0.75, 0.25, 0.25, 0, 1]) as Seg[];
  expect(parts).toHaveLength(3);
  expect(parts[0].a).toEqual([0,0]); expect(parts[2].b).toEqual([100,0]);
  expect(parts[0].b).toEqual(parts[1].a); expect(parts[1].b).toEqual(parts[2].a);
  expect(parts[1]).toEqual(S([25,0],[75,0]));
  expect(split(s, [])).toEqual([s]);
  const arcs = split(A([0,0],10,0,PI), [PI/2, 0, PI, PI/2]);
  expect(arcs).toEqual([A([0,0],10,0,PI/2), A([0,0],10,PI/2,PI)]);
});
test('closestParam on segment and arc (inside and outside span)', () => {
  expect(closestParam(S([0,0],[10,0]), [3,4])).toEqual({ t:0.3, dist:4 });
  expect(closestParam(S([0,0],[10,0]), [-3,4])).toEqual({ t:0, dist:5 });
  const arc = A([0,0],10,0,PI/2);
  const r = closestParam(arc, [20,20]);
  expect(r.t).toBeCloseTo(PI/4, 12); expect(r.dist).toBeCloseTo(Math.hypot(20,20)-10, 12);
  const near1 = closestParam(arc, [-1,-20]);    // outside the span: t0 end (10,0) is 22.8 away, t1 end (0,10) is 30.0
  expect(near1.t).toBe(0); expect(near1.dist).toBeCloseTo(Math.hypot(11,20), 12);
  const near2 = closestParam(arc, [-20,1]);
  expect(near2.t).toBe(PI/2); expect(near2.dist).toBeCloseTo(Math.hypot(20,9), 12);
  expect(closestParam(arc, [0,0])).toEqual({ t:0, dist:10 });
});
test('bbox includes arc extrema', () => {
  expect(bbox(S([5,1],[2,7]))).toEqual([[2,1],[5,7]]);
  expect(bbox(C([10,20],5))).toEqual([[5,15],[15,25]]);
  const b = bbox(A([0,0],10,0.25*PI,0.75*PI));
  expect(b[1][1]).toBe(10); expect(b[0][0]).toBeCloseTo(-10/Math.SQRT2, 12); expect(b[1][0]).toBeCloseTo(10/Math.SQRT2, 12);
  expect(b[0][1]).toBeCloseTo(10/Math.SQRT2, 12);
  const w = bbox(A([0,0],10,1.75*PI,2.25*PI));   // straddles angle 2π
  expect(w[1][0]).toBe(10);
});
test('greenArea: reversed flips, semicircle + diameter = half disk', () => {
  const arc = A([3,4],10,0,PI), dia = S([-7,4],[13,4]);
  expect(greenArea(arc, false) + greenArea(dia, false)).toBeCloseTo(50*PI, 10);
  expect(greenArea(arc, true)).toBe(-greenArea(arc, false));
  expect(greenArea(C([10,20],75), true)).toBeCloseTo(-Math.PI*75*75, 9);
  const sq: Curve[] = [S([0,0],[2,0]), S([2,0],[2,3]), S([2,3],[0,3]), S([0,3],[0,0])];
  expect(sq.reduce((s, c) => s + greenArea(c, false), 0)).toBe(6);
});
test('greenArea of split pieces sums to the whole', () => {
  const arc = A([5,-2],40,-0.3,2.1);
  const sum = split(arc, [0.1, 0.9, 1.7]).reduce((s, c) => s + greenArea(c, false), 0);
  expect(sum).toBeCloseTo(greenArea(arc, false), 9);
});
test('flatten includes both endpoints exactly', () => {
  const arc = A([0,0],50,0.2,2.9);
  const pts = flatten(arc, 0.01);
  expect(pts[0]).toEqual(pointAt(arc, 0.2)); expect(pts[pts.length-1]).toEqual(pointAt(arc, 2.9));
  expect(flatten(S([1,2],[3,4]), 0.01)).toEqual([[1,2],[3,4]]);
  const ring = flatten(C([0,0],100), 1000);      // huge maxErr still gives a usable ring
  expect(ring.length).toBeGreaterThanOrEqual(5);
  expect(ring[ring.length-1]).toEqual(ring[0]);
});
test('tangency at any angle is exactly one hit (RF5 sweep)', () => {
  const tol = 3e-4, c: Vec2 = [120, 80], r = 75;
  for (let k = 0; k < 48; k++) {
    const ang = k * PI / 24 + 0.01, u: Vec2 = [Math.cos(ang), Math.sin(ang)], T: Vec2 = [-u[1], u[0]];
    const P: Vec2 = [c[0] + r*u[0], c[1] + r*u[1]];
    expect(intersect(S([P[0]-400*T[0], P[1]-400*T[1]], [P[0]+400*T[0], P[1]+400*T[1]]), C(c, r), tol)).toHaveLength(1);
    expect(intersect(C(c, r), A([c[0]+125*u[0], c[1]+125*u[1]], 50, -1, -1+2*PI), tol)).toHaveLength(1);
    expect(intersect(C(c, r), C([c[0]+25*u[0], c[1]+25*u[1]], 50), tol)).toHaveLength(1);
  }
});

// ---- full circles: arbitrary t0, seamless split and overlap ----
let seed = 20261206;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const t0Sweep = Array.from({ length: 50 }, () => (rnd() - 0.5) * 4 * PI);
const circAt = (t0: number) => A([12.5, -7.25], 60, t0, t0 + 2 * PI);

test('full circle with any t0: closes exactly, exact area and bbox, seam hit once at t0', () => {
  for (const t0 of t0Sweep) {
    const c = circAt(t0);
    expect(pointAt(c, c.t1)).toEqual(pointAt(c, c.t0));
    expect(greenArea(c, false)).toBeCloseTo(PI * 3600, 9);
    const ring = flatten(c, 0.01);
    expect(ring[ring.length - 1]).toEqual(ring[0]);
    expect(bbox(c)).toEqual([[12.5 - 60, -7.25 - 60], [12.5 + 60, -7.25 + 60]]);
    const s0 = pointAt(c, t0), dir: Vec2 = [s0[0] - 12.5, s0[1] + 7.25];
    const hits = intersect(S([12.5, -7.25], [12.5 + 2 * dir[0], -7.25 + 2 * dir[1]]), c, 1e-6);
    expect(hits).toHaveLength(1);
    expect(hits[0].tq).toBe(t0);
  }
});
test('split of a full circle: k cuts → k pieces, wrap piece, bit-identical joints', () => {
  for (const t0 of t0Sweep) {
    const c = circAt(t0);
    const one = split(c, [t0 + 1]) as Arc[];
    expect(one).toHaveLength(1);
    expect(one[0].t0).toBe(t0 + 1);
    expect(one[0].t1 - one[0].t0).toBeCloseTo(2 * PI, 12);
    expect(pointAt(one[0], one[0].t1)).toEqual(pointAt(one[0], one[0].t0));
    expect(greenArea(one[0], false)).toBeCloseTo(PI * 3600, 9);
    for (const cuts of [[t0 + 1, t0 + 4], [t0 + 0.5, t0 + 2 - 2 * PI, t0 + 5]]) {   // second set has a cut given outside the window
      const parts = split(c, cuts) as Arc[];
      expect(parts).toHaveLength(cuts.length);
      for (let i = 0; i < parts.length; i++) {
        const nx = parts[(i + 1) % parts.length];
        expect(pointAt(parts[i], parts[i].t1)).toEqual(pointAt(nx, nx.t0));
        expect(parts[i].t1).toBeGreaterThan(parts[i].t0);
      }
      const last = parts[parts.length - 1];
      expect(last.t1 - parts[0].t0).toBeCloseTo(2 * PI, 12);
      expect(parts[0].t0).toBeCloseTo(t0 + cuts.map(t => ((t - t0) % (2*PI) + 2*PI) % (2*PI)).sort((x, y) => x - y)[0], 12);
      expect(parts.reduce((s, k) => s + greenArea(k, false), 0)).toBeCloseTo(PI * 3600, 9);
    }
  }
});
test('coincident full circles with different t0 overlap as one 2π interval each', () => {
  for (const [a, b] of [[0, 1], [1, 0], [-3, 5.5], [2, 2 + 1e-13]]) {
    const o = overlap(circAt(a), circAt(b), 1e-6);
    expect(o).toHaveLength(1);
    expect(o[0].p[1] - o[0].p[0]).toBeCloseTo(2 * PI, 12);
    expect(o[0].q[1] - o[0].q[0]).toBeCloseTo(2 * PI, 12);
    expect(o[0].q[0]).toBeGreaterThanOrEqual(b); expect(o[0].q[0]).toBeLessThan(b + 2 * PI);
    expect(intersect(circAt(a), circAt(b), 1e-6)).toEqual([]);
  }
});
test('full circle vs arc across its seam: one interval, running past t1', () => {
  const c = C([0,0],100), arc = A([0,0],100,-0.5,0.5);
  const o = overlap(c, arc, 1e-6);
  expect(o).toHaveLength(1);
  expectIntervals([o[0].p, o[0].q], [[2*PI - 0.5, 2*PI + 0.5], [-0.5, 0.5]]);
  const r = overlap(arc, c, 1e-6);
  expect(r).toHaveLength(1);
  expectIntervals([r[0].p, r[0].q], [[-0.5, 0.5], [2*PI - 0.5, 2*PI + 0.5]]);
  expect(intersect(c, arc, 1e-6)).toEqual([]);
});
