import { describe, expect, test } from 'vitest';
import { length, pointAt, type Curve } from '../../src/kernel/curves';
import { GeometryError } from '../../src/kernel/errors';
import { instantiate, resolveStrokes, translatesNear, type Domain, type Piece } from '../../src/kernel/instantiate';
import type { Stroke, Vec2 } from '../../src/kernel/types';
import { arc, bigArc500, g, greyCube, line, seg, withStrokes, xs } from './helpers';

const total = (ps: Piece[]) => ps.reduce((s, p) => s + length(p.curve), 0);

// ---------------------------------------------------------------------------------------------
// Brief tests

test('grey cube pieces total 600 mm', () => expect(total(instantiate(greyCube()).pieces)).toBeCloseTo(600, 6));
test('periodic diagonal on 1×1', () => expect(total(instantiate(withStrokes(greyCube(), [line('d', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[1,1]))])).pieces) - 600).toBeCloseTo(300*Math.SQRT2, 6));
test('segment spanning cells keeps its length (RF4)', () => { const s = seg('s', g(0,0,[0,1],[0,1]), g(3,2,[0,1],[0,1])); expect(total(instantiate(withStrokes(greyCube(), [s])).pieces) - 600).toBeCloseTo(Math.hypot(900,600), 6); });
test('arc larger than period keeps its length (RF4)', () => expect(total(instantiate(withStrokes(greyCube(), [bigArc500()])).pieces) - 600).toBeCloseTo(2*Math.PI*500, 3));
test('x-snap lands in the copy nearest `near`', () => { const r = resolveStrokes(withStrokes(greyCube(), [seg('s', xs('sk.v.0.0','sk.h.0.0',[1.05,0.02]), g(1,0,[1,2],[1,2]))])); const s = r.resolved.find(k => k.stroke === 's')!; expect(s.curves[0]).toMatchObject({ a:[expect.closeTo(300), expect.closeTo(0)] }); });
test('x-snap on an erased span still resolves', () => { const geom = { ...withStrokes(greyCube(), [seg('s', xs('sk.v.0.0','sk.h.0.0',[0,0]), g(0,0,[1,2],[1,2]))]), erasures:[{ stroke:'sk.v.0.0', near:[0,0.5] as Vec2 }] }; expect(instantiate(geom).notices).toEqual([]); });
test('forward x-snap reference → notice + skip', () => { const r = instantiate(withStrokes(greyCube(), [seg('s', xs('later','sk.h.0.0',[0.5,0.5]), g(0,0,[0,1],[0,1])), seg('later', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[1,1]))])); expect(r.notices).toContain('stroke s: snap did not resolve'); });
test.each([
  ['zero length', seg('z', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[1,2]))],
  ['line p = q',  line('z', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[1,2]))],
  ['zero radius', arc('z', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[1,2]))],
  ['zero radius with from/to', { ...arc('z', g(0,0,[1,2],[1,2]), g(0,0,[1,2],[1,2])), from: g(0,0,[3,4],[1,2]), to: g(0,0,[1,2],[3,4]) }],
  ['from only',   { ...arc('z', g(0,0,[1,2],[1,2]), g(0,0,[3,4],[1,2])), from: g(0,0,[3,4],[1,2]) }],
  ['from at c',   { ...arc('z', g(0,0,[1,2],[1,2]), g(0,0,[3,4],[1,2])), from: g(0,0,[1,2],[1,2]), to: g(0,0,[3,4],[1,2]) }],
  ['from = to',   { ...arc('z', g(0,0,[1,2],[1,2]), g(0,0,[3,4],[1,2])), from: g(0,0,[3,4],[1,2]), to: g(0,0,[3,4],[1,2]) }],
])('degenerate %s → notice (RF3)', (_, s) => expect(instantiate(withStrokes(greyCube(), [s as Stroke])).notices).toContain('stroke z: degenerate'));
test('erase whole vertical joint', () => expect(total(instantiate({ ...greyCube(), erasures:[{ stroke:'sk.v.0.0', near:[0,0.5] }] }).pieces)).toBeCloseTo(300, 6));
test('erasing a closed periodic diagonal leaves no stub (RF5)', () => { const geom = { ...withStrokes(greyCube(), [line('d', g(0,0,[1,4],[1,4]), g(0,0,[5,4],[5,4]))]), erasures:[{ stroke:'d', near:[0.5,0.5] as Vec2 }] }; expect(total(instantiate(geom).pieces)).toBeCloseTo(600, 6); });
test('full circle inside F has no seam (RF5)', () => { const r = instantiate(withStrokes(greyCube(), [arc('c', g(0,0,[5,6],[5,6]), g(0,0,[5,6],[29,30]))])); expect(r.pieces.filter(p => p.stroke === 'c')).toEqual([expect.objectContaining({ closedLoop: true })]); });
test('erasure far from stroke → notice', () => expect(instantiate({ ...greyCube(), erasures:[{ stroke:'sk.v.0.0', near:[0.5,0.5] }] }).notices[0]).toMatch(/^erasure 0: no edge near/));
test('guides never become pieces', () => { const r = instantiate(withStrokes(greyCube(), [{ ...line('d', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[1,1])), guide:true }])); expect(total(r.pieces)).toBeCloseTo(600, 6); expect(r.pieces.some(p => p.stroke === 'd')).toBe(false); expect(r.resolved.find(x => x.stroke === 'd')).toMatchObject({ guide: true, curves: [expect.objectContaining({ kind: 'seg' })] }); });

// ---------------------------------------------------------------------------------------------
// Extra pins for later tasks

const ends = (c: Curve): [Vec2, Vec2] => [pointAt(c, c.kind === 'seg' ? 0 : c.t0), pointAt(c, c.kind === 'seg' ? 1 : c.t1)];
/** Distance (in F's affine coordinates) of p from the nearest translate of an F side; 0 = on a side. */
function sideGap(d: Domain, p: Vec2): number {
  const det = d.A[0] * d.B[1] - d.A[1] * d.B[0];
  const r: Vec2 = [p[0] - d.O[0], p[1] - d.O[1]];
  const al = (r[0] * d.B[1] - r[1] * d.B[0]) / det;
  const be = (d.A[0] * r[1] - d.A[1] * r[0]) / det;
  const fr = (x: number) => Math.abs(x - Math.round(x));
  return Math.min(fr(al), fr(be));
}

describe('translatesNear', () => {
  test('900×600 mm segment vs the grey-cube F box', () => {
    const t = translatesNear([[0, 0], [900, 600]], [[114.59, 82.92], [414.59, 382.92]], { A: [300, 0], B: [0, 300] });
    expect(t).toHaveLength(12);
    expect(t).toContainEqual([-2, -1]);
    expect(t).toContainEqual([1, 1]);
    expect(t).not.toContainEqual([2, 0]);
    expect(t).not.toContainEqual([-3, 0]);
  });
  test('skewed period basis is enumerated exactly', () => {
    const d = { A: [300, 0] as Vec2, B: [150, 300] as Vec2 };
    const t = translatesNear([[0, 0], [10, 10]], [[0, 0], [10, 10]], d);
    expect(t).toEqual([[0, 0]]);
  });
  test('non-finite or huge ranges throw GeometryError internal instead of looping (Task 8 fix)', () => {
    const d = { A: [300, 0] as Vec2, B: [0, 300] as Vec2 };
    const internal = (f: () => unknown) => { let err: unknown; try { f(); } catch (e) { err = e; } expect(err).toBeInstanceOf(GeometryError); expect((err as GeometryError).code).toBe('internal'); };
    internal(() => translatesNear([[0, 0], [1, 1]], [[1e20, 1e20], [1e20, 1e20]], d)); // m ≈ 3e17: m++ is a no-op
    internal(() => translatesNear([[0, 0], [1, 1]], [[0, 0], [1e12, 1]], d)); // billions of candidates
    internal(() => translatesNear([[0, 0], [1, 1]], [[NaN, 0], [1, 1]], d));
    internal(() => translatesNear([[-Infinity, 0], [1, 1]], [[0, 0], [1, 1]], d));
    expect(translatesNear([[0, 0], [1, 1]], [[5, 5], [4, 4]], d)).toEqual([]); // empty target box: nothing, not an error
  });
});

describe('domain', () => {
  test('grey cube domain uses the golden offset and derived tolerances', () => {
    const { domain } = instantiate(greyCube());
    expect(domain.O[0]).toBeCloseTo(114.589803375, 6);
    expect(domain.O[1]).toBeCloseTo(82.917960675, 6);
    expect(domain.A).toEqual([300, 0]);
    expect(domain.B).toEqual([0, 300]);
    expect(domain.tolMm).toBeCloseTo(3e-4, 12);
    expect(domain.flatMm).toBeCloseTo(3e-2, 12);
    expect(domain.minCellMm).toBe(300);
  });
  test('an endpoint on the first F side forces a shifted offset', () => {
    // u = 0.38196601125 puts the endpoint exactly on F's left side line x = O.x.
    const r = instantiate(withStrokes(greyCube(), [seg('s', g(0,0,[38196601125,100000000000],[1,7]), g(0,0,[2,3],[5,7]))]));
    expect(r.domain.O[0]).not.toBeCloseTo(114.589803375, 3);
    const s = r.resolved.find(k => k.stroke === 's')!;
    for (const e of ends(s.curves[0])) expect(sideGap(r.domain, e) * 300).toBeGreaterThan(10 * r.domain.tolMm);
    expect(total(r.pieces.filter(p => p.stroke === 's'))).toBeCloseTo(length(s.curves[0]), 6);
  });
});

describe('resolution', () => {
  test('duplicate ids throw duplicate-id', () => {
    const geom = withStrokes(greyCube(), [seg('sk.h.0.0', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[1,2]))]);
    expect(() => resolveStrokes(geom)).toThrow(GeometryError);
    expect(() => resolveStrokes(geom)).toThrow(/^duplicate-id/);
  });
  test('periodic line with an x-snap endpoint → notice', () => {
    const r = instantiate(withStrokes(greyCube(), [line('l', xs('sk.v.0.0', 'sk.h.0.0', [0, 0]), g(0,0,[1,2],[1,2]))]));
    expect(r.notices).toContain('stroke l: periodic line needs grid snaps');
    expect(r.resolved.find(k => k.stroke === 'l')).toBeUndefined();
  });
  test('x-snap of strokes that never meet → notice + skip', () => {
    const r = instantiate(withStrokes(greyCube(), [
      seg('a', g(0,0,[1,4],[1,4]), g(0,0,[1,4],[1,2])),
      seg('b', g(0,0,[3,4],[1,4]), g(0,0,[3,4],[1,2])),
      seg('s', xs('a', 'b', [0.5, 0.5]), g(0,0,[1,2],[1,2])),
    ]));
    expect(r.notices).toEqual(['stroke s: snap did not resolve']);
    expect(r.pieces.some(p => p.stroke === 's')).toBe(false);
  });
  test('periodic line loop length: direction (1,2) on 2×1 repeat wraps twice in u', () => {
    const geom = { ...withStrokes(greyCube(), [line('l', g(0,0,[0,1],[1,2]), g(0,0,[1,2],[3,2]))]), repeat: [2, 1] as [number, number] };
    const l = resolveStrokes(geom).resolved.find(k => k.stroke === 'l')!;
    // primitive (1,2): k·1 ≡ 0 mod 2 and k·2 ≡ 0 mod 1 → k = 2; loop = 2·(300, 600) = (600, 1200)
    expect(l.closed).toBe(true);
    expect(l.curves).toHaveLength(1);
    expect(length(l.curves[0])).toBeCloseTo(Math.hypot(600, 1200), 9);
  });
  test('strokeIndex counts skeleton strokes first', () => {
    const r = resolveStrokes(withStrokes(greyCube(), [seg('s', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[1,2]))]));
    expect(r.resolved.map(k => [k.stroke, k.strokeIndex])).toEqual([['sk.h.0.0', 0], ['sk.v.0.0', 1], ['s', 2]]);
  });
});

describe('erasures', () => {
  test('a closed periodic line erased at one span leaves one open segment, re-based across the seam', () => {
    // Line y = 150 from x = 75 (seam) with cuts at x = 150 (t = .25) and x = 300 (t = .75).
    const geom = {
      ...withStrokes(greyCube(), [line('l', g(0,0,[1,4],[1,2]), g(0,0,[5,4],[1,2])), seg('m', g(0,0,[1,2],[0,1]), g(0,0,[1,2],[1,1]))]),
      erasures: [{ stroke: 'l', near: [0.75, 0.5] as Vec2 }],
    };
    const r = instantiate(geom);
    expect(r.notices).toEqual([]);
    const l = r.resolved.find(k => k.stroke === 'l')!;
    expect(l.closed).toBe(false);
    expect(l.curves).toHaveLength(1);
    const c = l.curves[0];
    expect(c.kind).toBe('seg');
    const [a, b] = ends(c);
    expect(a[0]).toBeCloseTo(300, 9); expect(a[1]).toBeCloseTo(150, 9);
    expect(b[0]).toBeCloseTo(450, 9); expect(b[1]).toBeCloseTo(150, 9);
    expect(total(r.pieces.filter(p => p.stroke === 'l'))).toBeCloseTo(150, 6);
  });
  test('a full circle erased at one span leaves the complementary arc', () => {
    // Circle at the origin, r = 150: cut by h at 0, π and by v at π/2, 3π/2.
    const geom = { ...withStrokes(greyCube(), [arc('c', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[0,1]))]), erasures: [{ stroke: 'c', near: [0.354, 0.354] as Vec2 }] };
    const r = instantiate(geom);
    expect(r.notices).toEqual([]);
    const c = r.resolved.find(k => k.stroke === 'c')!;
    expect(c.closed).toBe(false);
    expect(c.curves).toHaveLength(1);
    expect(c.curves[0]).toMatchObject({ kind: 'arc', t0: expect.closeTo(Math.PI / 2, 9), t1: expect.closeTo(2 * Math.PI, 9) });
    expect(total(r.pieces.filter(p => p.stroke === 'c'))).toBeCloseTo(0.75 * 2 * Math.PI * 150, 6);
  });
  test('erasing a span of a self-overlapping stroke removes the edge on the torus (900 mm seg, 300 mm period)', () => {
    const geom = {
      ...withStrokes(greyCube(), [seg('s', g(0,0,[0,1],[1,2]), g(3,0,[0,1],[1,2]))]),
      erasures: [
        { stroke: 'sk.v.0.0', near: [0, 0.25] as Vec2 },
        { stroke: 'sk.v.0.0', near: [0, 0.75] as Vec2 },
        { stroke: 's', near: [1.5, 0.5] as Vec2 },
      ],
    };
    const r = instantiate(geom);
    expect(r.notices).toEqual([]);
    expect(r.resolved.find(k => k.stroke === 'sk.v.0.0')!.curves).toEqual([]);
    expect(r.resolved.find(k => k.stroke === 's')!.curves).toEqual([]);
    expect(r.pieces.filter(p => p.stroke === 's')).toEqual([]);
  });
  test('partial self-overlap: erasing [0, 150] of a 450 mm seg also removes [300, 450]', () => {
    // Cuts at x = 0, 300 (v) and 150, 300 (own-translate overlap ends) → spans [0,150], [150,300], [300,450].
    const geom = { ...withStrokes(greyCube(), [seg('s', g(0,0,[0,1],[1,2]), g(1,0,[1,2],[1,2]))]), erasures: [{ stroke: 's', near: [0.25, 0.5] as Vec2 }] };
    const r = instantiate(geom);
    expect(r.notices).toEqual([]);
    const s = r.resolved.find(k => k.stroke === 's')!;
    expect(s.curves).toHaveLength(1);
    const [a, b] = ends(s.curves[0]);
    expect(a[0]).toBeCloseTo(150, 9); expect(b[0]).toBeCloseTo(300, 9);
    expect(total(r.pieces.filter(p => p.stroke === 's'))).toBeCloseTo(150, 6);
  });
  test('a closed periodic line overlapping a skeleton line: erasing one span leaves the rest', () => {
    // l lies on y = 0 (on top of sk.h); cuts by v at x = 0 (seam) and m at x = 150.
    const geom = {
      ...withStrokes(greyCube(), [line('l', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[0,1])), seg('m', g(0,0,[1,2],[0,1]), g(0,0,[1,2],[1,1]))]),
      erasures: [{ stroke: 'l', near: [0.75, 0] as Vec2 }],
    };
    const l = resolveStrokes(geom).resolved.find(k => k.stroke === 'l')!;
    expect(l.closed).toBe(false);
    expect(l.curves.map(length)).toEqual([expect.closeTo(150, 9)]);
  });
  test('erasure on an unknown stroke → notice', () => {
    expect(instantiate({ ...greyCube(), erasures: [{ stroke: 'nope', near: [0, 0] }] }).notices).toEqual(['erasure 0: no edge near [0, 0] on nope']);
  });
  test('erasing a span of a 600 mm seg on a 300 mm period removes the whole torus edge', () => {
    const geom = { ...withStrokes(greyCube(), [seg('s', g(0,0,[0,1],[1,2]), g(2,0,[0,1],[1,2]))]), erasures: [{ stroke: 's', near: [0.5, 0.5] as Vec2 }] };
    expect(resolveStrokes(geom).resolved.find(k => k.stroke === 's')!.curves).toEqual([]);
  });
  test('erasure of a middle span splits a non-overlapping open segment in two', () => {
    // s: x 75 → 375 at y = 150; cut by m (x = 150) and v (x = 300) → remove [150, 300].
    const geom = {
      ...withStrokes(greyCube(), [seg('s', g(0,0,[1,4],[1,2]), g(1,0,[1,4],[1,2])), seg('m', g(0,0,[1,2],[0,1]), g(0,0,[1,2],[1,1]))]),
      erasures: [{ stroke: 's', near: [0.75, 0.5] as Vec2 }],
    };
    const s = resolveStrokes(geom).resolved.find(k => k.stroke === 's')!;
    expect(s.curves.map(length)).toEqual([expect.closeTo(75, 9), expect.closeTo(75, 9)]);
  });
});

describe('clipping', () => {
  test('a full circle crossing F is split only at F sides', () => {
    const r = instantiate(withStrokes(greyCube(), [arc('c', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[0,1]))]));
    const ps = r.pieces.filter(p => p.stroke === 'c');
    expect(ps.length).toBeGreaterThan(1);
    expect(ps.every(p => !p.closedLoop)).toBe(true);
    for (const p of ps) for (const e of ends(p.curve)) expect(sideGap(r.domain, e)).toBeLessThan(1e-9);
    expect(total(ps)).toBeCloseTo(2 * Math.PI * 150, 6);
  });
  test('a periodic line has no seam vertex inside F', () => {
    const r = instantiate(withStrokes(greyCube(), [line('d', g(0,0,[1,4],[1,4]), g(0,0,[5,4],[5,4]))]));
    const ps = r.pieces.filter(p => p.stroke === 'd');
    for (const p of ps) for (const e of ends(p.curve)) expect(sideGap(r.domain, e)).toBeLessThan(1e-9);
    expect(total(ps)).toBeCloseTo(300 * Math.SQRT2, 6);
  });
  test('pieces carry stroke ids and indices', () => {
    const r = instantiate(greyCube());
    expect(new Set(r.pieces.map(p => `${p.stroke}:${p.strokeIndex}`))).toEqual(new Set(['sk.h.0.0:0', 'sk.v.0.0:1']));
  });
  test('output is finite', () => {
    const r = instantiate(withStrokes(greyCube(), [bigArc500(), line('d', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[1,1]))]));
    expect(JSON.stringify(r)).not.toMatch(/null|Infinity|NaN/);
  });
});
