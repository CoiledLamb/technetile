import { describe, expect, test } from 'vitest';
import { buildArrangement, GeometryError, intersectionSnapCandidates, rectPeriod, toLattice } from '../../src/kernel/index';
import type { Geometry, Vec2 } from '../../src/kernel/index';
import { resolveStrokes } from '../../src/kernel/instantiate';
import { validateSkeleton } from '../../src/kernel/lattice';
import { arc, centreTriangle, circleInTile, g, greyCube, line, planks, poured, runningBond, seg, sq, withStrokes, xs } from './helpers';

const finiteDeep = (x: unknown): boolean => typeof x === 'number' ? Number.isFinite(x) : Array.isArray(x) ? x.every(finiteDeep) : x && typeof x === 'object' ? Object.values(x).every(finiteDeep) : true;
/** finiteDeep, and no −0 either (toEqual tells −0 from 0, JSON does not). */
const cleanDeep = (x: unknown): boolean => typeof x === 'number' ? Number.isFinite(x) && !Object.is(x, -0) : Array.isArray(x) ? x.every(cleanDeep) : x !== null && typeof x === 'object' ? Object.values(x).every(cleanDeep) : true;

test('JSON round-trip is lossless', () => { for (const geom of [centreTriangle(), planks(), poured(), circleInTile(75)]) { const a = buildArrangement(geom); expect(finiteDeep(a)).toBe(true); expect(JSON.parse(JSON.stringify(a))).toEqual(a); } });
test('deterministic', () => expect(buildArrangement(circleInTile(75))).toEqual(buildArrangement(circleInTile(75))));
test('guides are exposed', () => expect(buildArrangement(withStrokes(greyCube(), [{ ...line('d', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[1,1])), guide:true }])).guides).toHaveLength(1));
test('intersection snap candidates include guide crossings', () => { const geom = withStrokes(greyCube(), [{ ...arc('gc', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[1,2])), guide:true }]); const xs = intersectionSnapCandidates(geom, [[0,0],[300,300]]); expect(xs.some(s => Math.abs(s.p[0] - 300*(2-Math.SQRT2)/2) < 1e-6 || Math.abs(s.p[1] - 300*(2-Math.SQRT2)/2) < 1e-6)).toBe(true); });
test('notices aggregate from all stages', () => expect(buildArrangement({ ...greyCube(), erasures:[{ stroke:'x', near:[0,0] }], roles:[{ at:{ stroke:'y', near:[0,0] }, role:'groove' }] }).notices).toHaveLength(2));
test('invalid structure throws GeometryError', () => expect(() => buildArrangement({ ...greyCube(), repeat:[0,1] })).toThrow(GeometryError));

describe('Arrangement shape', () => {
  const geoms: [string, Geometry][] = [
    ['greyCube', greyCube()], ['runningBond', runningBond()], ['centreTriangle', centreTriangle()], ['circleInTile(75)', circleInTile(75)],
    ['planks', planks()], ['poured', poured()],
    ['rotated 45°', { ...greyCube(), skeleton: { ...sq(600, 300), rotationDeg: 45 } }],
    ['hexagon 30°', { ...greyCube(), skeleton: { lattice: 'hexagon', cellMm: [100, 100], rotationDeg: 30, drop: [0, 1] } }],
    ['triangle 2×2', { ...greyCube(), repeat: [2, 2], skeleton: { lattice: 'triangle', cellMm: [200, 200], rotationDeg: 0, drop: [0, 1] } }],
  ];
  test.each(geoms)('no −0, NaN or Infinity anywhere: %s', (_, geom) => {
    const a = buildArrangement(geom);
    expect(cleanDeep(a)).toBe(true);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
  });
  test('period, rect, hash and the stage outputs are assembled', () => {
    const a = buildArrangement(runningBond());
    expect(a.period.A).toEqual([600, 0]);
    expect(a.period.B).toEqual([300, 300]);
    expect(a.rect).toEqual(rectPeriod(runningBond().skeleton, [1, 1]));
    expect(a.torus.faces).toHaveLength(1);
    expect(a.classified.faceClass).toHaveLength(1);
    expect(a.hash).toMatch(/^[0-9a-f]+$/);
    expect(a.notices).toEqual([]);
    expect(a.guides).toEqual([]);
  });
  test('guides are the resolved, unclipped guide curves in stroke order', () => {
    const geom = withStrokes(greyCube(), [
      { ...arc('g1', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[1,2])), guide: true },
      seg('solid', g(0,0,[0,1],[1,2]), g(0,0,[1,1],[1,2])),
      { ...seg('g2', g(0,0,[0,1],[0,1]), g(2,2,[0,1],[0,1])), guide: true },
    ]);
    const a = buildArrangement(geom);
    expect(a.guides).toHaveLength(2);
    expect(a.guides[0]).toMatchObject({ kind: 'arc', r: expect.closeTo(150 * Math.SQRT2, 9) });
    expect(a.guides[1]).toEqual({ kind: 'seg', a: [0, 0], b: [600, 600] }); // longer than the period: not clipped
  });
});

describe('intersection snap candidates', () => {
  const octagon = () => withStrokes(greyCube(), [{ ...arc('gc', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[1,2])), guide: true }]);
  test('refs carry near = toLattice(p), a before b in stroke order, no duplicates', () => {
    const geom = octagon();
    const out = intersectionSnapCandidates(geom, [[0, 0], [300, 300]]);
    // The circle of r = 150√2 around each corner crosses each joint copy in the window: 4 cut points on the cell sides.
    const c = 300 - 150 * Math.SQRT2;
    for (const want of [[c, 0], [300 - c, 0], [0, c], [0, 300 - c]] as Vec2[]) {
      expect(out.some(s => Math.hypot(s.p[0] - want[0], s.p[1] - want[1]) < 1e-9), `[${want}]`).toBe(true);
    }
    const order = resolveStrokes(geom).resolved.map(r => r.stroke);
    for (const s of out) {
      expect(s.ref.k).toBe('x');
      if (s.ref.k !== 'x') continue;
      expect(order.indexOf(s.ref.a)).toBeLessThan(order.indexOf(s.ref.b));
      expect(s.ref.near).toEqual(toLattice(geom.skeleton, s.p));
      const tol = 1e-6 * 300; // the window is inclusive within tolMm
      expect(s.p[0]).toBeGreaterThanOrEqual(-tol); expect(s.p[0]).toBeLessThanOrEqual(300 + tol);
      expect(s.p[1]).toBeGreaterThanOrEqual(-tol); expect(s.p[1]).toBeLessThanOrEqual(300 + tol);
    }
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      expect(Math.hypot(out[i].p[0] - out[j].p[0], out[i].p[1] - out[j].p[1])).toBeGreaterThan(1e-6 * 300);
    }
  });
  test('every returned ref, appended as a stroke endpoint, re-resolves to p', () => {
    for (const geom of [octagon(), centreTriangle(), circleInTile(75), withStrokes(runningBond(), [line('d', g(0,0,[0,1],[0,1]), g(0,0,[1,1],[1,1]))])]) {
      const out = intersectionSnapCandidates(geom, [[-100, -100], [700, 500]]);
      expect(out.length).toBeGreaterThan(0);
      for (const s of out) {
        const probe = withStrokes(geom, [seg('probe', s.ref, g(7, 7, [1, 3], [1, 5]))]);
        const r = resolveStrokes(probe).resolved.find(x => x.stroke === 'probe');
        expect(r, JSON.stringify(s.ref)).toBeDefined();
        const a = r!.curves[0].kind === 'seg' ? r!.curves[0].a : [NaN, NaN];
        expect(Math.hypot(a[0] - s.p[0], a[1] - s.p[1])).toBeLessThan(1e-9);
      }
    }
  });
  test('x-snaps of x-snapped strokes are found too', () => {
    const geom = withStrokes(greyCube(), [
      { ...arc('gc', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[1,2])), guide: true },
      // From the octagon cut point (87.87, 0) to the top-edge midpoint (150, 300): crosses the guide circle.
      seg('cut', xs('sk.h.0.0', 'gc', toLattice(sq(300, 300), [300 - 150 * Math.SQRT2, 0])), g(0,0,[1,2],[1,1])),
    ]);
    const out = intersectionSnapCandidates(geom, [[0, 0], [300, 300]]);
    const onCut = out.filter(s => s.ref.k === 'x' && s.ref.b === 'cut');
    expect(onCut.some(s => s.p[1] > 1 && s.p[1] < 299)).toBe(true);
  });
  test('the window must lie within the lattice range recipes accept (Task 8 fix)', () => {
    const invalid = (w: [Vec2, Vec2], geom: Geometry = greyCube()) => { let err: unknown; try { intersectionSnapCandidates(geom, w); } catch (e) { err = e; } expect(err).toBeInstanceOf(GeometryError); expect((err as GeometryError).code).toBe('window-invalid'); };
    invalid([[1e20, 1e20], [1e20, 1e20]]); // tiny but far away: used to hang in translatesNear
    invalid([[0, 0], [64 * 300 + 1, 0]]);
    invalid([[-64 * 300 - 1, 0], [0, 0]]);
    invalid([[0, 0], [0, 1e9]]);
    // Triangle s = 200: (0, 12000) mm is only 12 m away but lattice v ≈ 69; lattice coordinates count, not mm.
    invalid([[0, 0], [0, 12000]], { ...greyCube(), skeleton: { lattice: 'triangle', cellMm: [200, 200], rotationDeg: 0, drop: [0, 1] } });
    expect(() => intersectionSnapCandidates(greyCube(), [[-64 * 300, -64 * 300], [64 * 300, 64 * 300]])).not.toThrow();
  });
  test('refs from a window at the edge of the range are valid recipes and re-resolve to p (Task 8 fix)', () => {
    const geom = withStrokes(greyCube(), [{ ...arc('gc', g(0,0,[0,1],[0,1]), g(0,0,[1,2],[1,2])), guide: true }]);
    const out = intersectionSnapCandidates(geom, [[63 * 300 - 20, 63 * 300 - 20], [64 * 300, 64 * 300]]);
    expect(out.length).toBeGreaterThan(0);
    for (const s of out) {
      if (s.ref.k !== 'x') throw new Error('x-snap expected');
      expect(Math.max(Math.abs(s.ref.near[0]), Math.abs(s.ref.near[1]))).toBeLessThanOrEqual(64);
      const probe = withStrokes(geom, [seg('probe', s.ref, g(60, 60, [1, 3], [1, 5]))]);
      expect(() => buildArrangement(probe)).not.toThrow();
      const r = resolveStrokes(probe).resolved.find(x => x.stroke === 'probe')!;
      const a = r.curves[0].kind === 'seg' ? r.curves[0].a : [NaN, NaN];
      expect(Math.hypot(a[0] - s.p[0], a[1] - s.p[1])).toBeLessThan(1e-9);
    }
  });
  test('the window is inclusive and only returns copies inside it', () => {
    const out = intersectionSnapCandidates(greyCube(), [[0, 0], [600, 300]]);
    // sk.h × sk.v meet at every lattice corner: (0,0), (300,0), (600,0), (0,300), (300,300), (600,300).
    expect(out.map(s => s.p).sort((p, q) => p[0] - q[0] || p[1] - q[1])).toEqual([[0, 0], [0, 300], [300, 0], [300, 300], [600, 0], [600, 300]]);
  });
});

describe('malformed recipes throw GeometryError, never TypeError', () => {
  const base = greyCube() as unknown as Record<string, unknown>;
  const sk = base.skeleton as Record<string, unknown>;
  const st = (s: unknown) => ({ ...base, strokes: [s] });
  const gs = { k: 'g', i: 0, j: 0, u: [0, 1], v: [0, 1] };
  const cases: [string, unknown, RegExp][] = [
    ['null', null, /^recipe-invalid/],
    ['a number', 42, /^recipe-invalid/],
    ['an array', [], /^recipe-invalid/],
    ['no skeleton', { ...base, skeleton: undefined }, /^recipe-invalid/],
    ['skeleton is a string', { ...base, skeleton: 'square' }, /^recipe-invalid/],
    ['unknown lattice', { ...base, skeleton: { ...sk, lattice: 'pentagon' } }, /^recipe-invalid/],
    ['cellMm missing', { ...base, skeleton: { ...sk, cellMm: undefined } }, /^size-invalid/],
    ['cellMm one number', { ...base, skeleton: { ...sk, cellMm: [300] } }, /^size-invalid/],
    ['cellMm strings', { ...base, skeleton: { ...sk, cellMm: ['300', '300'] } }, /^size-invalid/],
    ['cellMm Infinity', { ...base, skeleton: { ...sk, cellMm: [Infinity, 300] } }, /^size-invalid/],
    ['cellMm absurdly large', { ...base, skeleton: { ...sk, cellMm: [1e300, 1e300] } }, /^size-invalid/],
    ['rotation a string', { ...base, skeleton: { ...sk, rotationDeg: '45' } }, /^rotation-invalid/],
    ['drop missing', { ...base, skeleton: { ...sk, drop: undefined } }, /^drop-invalid/],
    ['drop a number', { ...base, skeleton: { ...sk, drop: 0.5 } }, /^drop-invalid/],
    ['drop zero denominator', { ...base, skeleton: { ...sk, drop: [1, 0] } }, /^drop-invalid/],
    ['intervals a string', { ...base, skeleton: { ...sk, intervals: 'x' } }, /^intervals-invalid/],
    ['intervals.x a number', { ...base, skeleton: { ...sk, intervals: { x: 0.5 } } }, /^intervals-invalid/],
    ['intervals null', { ...base, skeleton: { ...sk, intervals: null } }, /^intervals-invalid/],
    ['repeat missing', { ...base, repeat: undefined }, /^repeat-range/],
    ['repeat a number', { ...base, repeat: 2 }, /^repeat-range/],
    ['repeat one entry', { ...base, repeat: [1] }, /^repeat-range/],
    ['repeat floats', { ...base, repeat: [1.5, 1] }, /^repeat-range/],
    ['strokes missing', { ...base, strokes: undefined }, /^recipe-invalid/],
    ['strokes an object', { ...base, strokes: {} }, /^recipe-invalid/],
    ['erasures missing', { ...base, erasures: undefined }, /^recipe-invalid/],
    ['roles missing', { ...base, roles: undefined }, /^recipe-invalid/],
    ['stroke null', st(null), /^recipe-invalid/],
    ['stroke without id', st({ kind: 'seg', p: gs, q: gs }), /^recipe-invalid/],
    ['stroke numeric id', st({ id: 7, kind: 'seg', p: gs, q: gs }), /^recipe-invalid/],
    ['unknown stroke kind', st({ id: 's', kind: 'spline', p: gs, q: gs }), /^recipe-invalid/],
    ['seg without q', st({ id: 's', kind: 'seg', p: gs }), /^recipe-invalid/],
    ['arc without r', st({ id: 's', kind: 'arc', c: gs }), /^recipe-invalid/],
    ['arc with a malformed from', st({ id: 's', kind: 'arc', c: gs, r: gs, from: 3, to: gs }), /^recipe-invalid/],
    ['guide not boolean', st({ id: 's', kind: 'seg', p: gs, q: gs, guide: 'yes' }), /^recipe-invalid/],
    ['snap with unknown k', st({ id: 's', kind: 'seg', p: { ...gs, k: 'z' }, q: gs }), /^recipe-invalid/],
    ['snap i not an integer', st({ id: 's', kind: 'seg', p: { ...gs, i: 0.5 }, q: gs }), /^recipe-invalid/],
    ['snap i NaN', st({ id: 's', kind: 'seg', p: { ...gs, i: NaN }, q: gs }), /^recipe-invalid/],
    ['snap i far away', st({ id: 's', kind: 'seg', p: { ...gs, i: 1e9 }, q: gs }), /^recipe-invalid/],
    ['snap u not a Rat', st({ id: 's', kind: 'seg', p: { ...gs, u: 0.5 }, q: gs }), /^recipe-invalid/],
    ['snap u zero denominator', st({ id: 's', kind: 'seg', p: { ...gs, u: [1, 0] }, q: gs }), /^recipe-invalid/],
    ['snap u negative denominator', st({ id: 's', kind: 'seg', p: { ...gs, u: [1, -2] }, q: gs }), /^recipe-invalid/],
    ['snap u float numerator', st({ id: 's', kind: 'seg', p: { ...gs, u: [0.5, 1] }, q: gs }), /^recipe-invalid/],
    ['snap u three entries', st({ id: 's', kind: 'seg', p: { ...gs, u: [1, 2, 3] }, q: gs }), /^recipe-invalid/],
    ['snap u huge', st({ id: 's', kind: 'seg', p: { ...gs, u: [1e12, 1] }, q: gs }), /^recipe-invalid/],
    ['x-snap without b', st({ id: 's', kind: 'seg', p: { k: 'x', a: 'sk.h.0.0', near: [0, 0] }, q: gs }), /^recipe-invalid/],
    ['x-snap near NaN', st({ id: 's', kind: 'seg', p: { k: 'x', a: 'sk.h.0.0', b: 'sk.v.0.0', near: [NaN, 0] }, q: gs }), /^recipe-invalid/],
    ['x-snap near far away', st({ id: 's', kind: 'seg', p: { k: 'x', a: 'sk.h.0.0', b: 'sk.v.0.0', near: [1e300, 0] }, q: gs }), /^recipe-invalid/],
    ['x-snap near a string', st({ id: 's', kind: 'seg', p: { k: 'x', a: 'sk.h.0.0', b: 'sk.v.0.0', near: '0,0' }, q: gs }), /^recipe-invalid/],
    ['erasure null', { ...base, erasures: [null] }, /^recipe-invalid/],
    ['erasure without near', { ...base, erasures: [{ stroke: 'sk.h.0.0' }] }, /^recipe-invalid/],
    ['erasure near Infinity', { ...base, erasures: [{ stroke: 'sk.h.0.0', near: [Infinity, 0] }] }, /^recipe-invalid/],
    ['erasure numeric stroke', { ...base, erasures: [{ stroke: 1, near: [0, 0] }] }, /^recipe-invalid/],
    ['role without at', { ...base, roles: [{ role: 'groove' }] }, /^recipe-invalid/],
    ['role at malformed', { ...base, roles: [{ at: { stroke: 'sk.h.0.0', near: [0] }, role: 'groove' }] }, /^recipe-invalid/],
    ['unknown role', { ...base, roles: [{ at: { stroke: 'sk.h.0.0', near: [0.5, 0] }, role: 'grout' }] }, /^recipe-invalid/],
  ];
  test.each(cases)('%s', (_, geom, code) => {
    let err: unknown;
    try { buildArrangement(geom as Geometry); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(GeometryError);
    expect((err as Error).message).toMatch(code);
  });
  test('validateSkeleton alone is robust to malformed repeat, drop and intervals', () => {
    const throwsGeometryError = (f: () => void, code: RegExp) => {
      let err: unknown;
      try { f(); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(GeometryError);
      expect((err as Error).message).toMatch(code);
    };
    throwsGeometryError(() => validateSkeleton(sq(300, 300), undefined as never), /^repeat-range/);
    throwsGeometryError(() => validateSkeleton(sq(300, 300), 3 as never), /^repeat-range/);
    throwsGeometryError(() => validateSkeleton({ ...sq(300, 300), drop: undefined as never }, [1, 1]), /^drop-invalid/);
    throwsGeometryError(() => validateSkeleton({ ...sq(300, 300), drop: 7 as never }, [1, 1]), /^drop-invalid/);
    throwsGeometryError(() => validateSkeleton({ ...sq(300, 300), intervals: { x: 5 as never } }, [1, 1]), /^intervals-invalid/);
    throwsGeometryError(() => validateSkeleton({ ...sq(300, 300), cellMm: undefined as never }, [1, 1]), /^size-invalid/);
    throwsGeometryError(() => validateSkeleton(undefined as never, [1, 1]), /^recipe-invalid/);
  });
  test('a malformed recipe also throws from intersectionSnapCandidates', () => {
    expect(() => intersectionSnapCandidates({ ...greyCube(), strokes: [null] } as unknown as Geometry, [[0, 0], [1, 1]])).toThrow(GeometryError);
    expect(() => intersectionSnapCandidates(greyCube(), [[0, 0], [NaN, 1]])).toThrow(GeometryError);
  });
});
