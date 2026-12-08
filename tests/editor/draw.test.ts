import { describe, expect, test } from 'vitest';
import { DEFAULT_SURFACE } from '../../src/editor/surface';
import { cancel, dropCursor, drawClick, drawMove, initDraw, preview, setTool, toggleGuide, type DrawState } from '../../src/editor/tools/draw';
import type { Built } from '../../src/editor/kernelClient';
import { curveOverflow } from '../../src/editor/copies';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { normalizeStroke, snapsNear, type Snap } from '../../src/editor/snaps';
import { buildArrangement, intersectionSnapCandidates, type Geometry, type SnapRef, type Stroke, type Vec2 } from '../../src/kernel';
import { resolveStrokes } from '../../src/kernel/instantiate';
import { g, seg, withStrokes } from '../kernel/helpers';
import { starters } from './starters';

// Grey cube: square 300 mm, snap density 2, so a snap is (i + u/2, j + v/2) cells.
const sn = (x: number, y: number): Snap => {
  const i = Math.floor(x), j = Math.floor(y);
  return { ref: g(i, j, [Math.round((x - i) * 2), 2], [Math.round((y - j) * 2), 2]), p: [x * 300, y * 300] };
};
const grey = (): Recipe => GREY_CUBE;
const withStroke = (r: Recipe, s: Stroke): Recipe => ({ ...r, geometry: withStrokes(r.geometry, [s]) });
/** Clicks in order on one recipe; returns the strokes made and the final state. */
function clicks(s0: DrawState, r: Recipe, ats: Snap[]): { s: DrawState; strokes: Stroke[] } {
  let s = s0;
  let rr = r;
  const strokes: Stroke[] = [];
  for (const at of ats) {
    const out = drawClick(s, at, rr);
    s = out.state;
    if (out.stroke) { strokes.push(out.stroke); rr = withStroke(rr, out.stroke); }
  }
  return { s, strokes };
}
const onCircle = (c: Vec2, r: number, deg: number): Vec2 => [c[0] + r * Math.cos(deg * Math.PI / 180), c[1] + r * Math.sin(deg * Math.PI / 180)];
const noticesOf = (r: Recipe, s: Stroke): string[] => buildArrangement(withStrokes(r.geometry, [s])).notices;

describe('segment', () => {
  test('two clicks make a stroke; a third chains from the previous end; Esc clears', () => {
    const a = sn(0, 0), b = sn(0.5, 0), c = sn(0.5, 0.5);
    const one = clicks(initDraw('segment'), grey(), [a, b]);
    expect(one.strokes).toHaveLength(1);
    expect(one.strokes[0]).toMatchObject({ kind: 'seg', p: a.ref, q: b.ref });
    expect(one.s.pending).toEqual([b]);
    const two = clicks(initDraw('segment'), grey(), [a, b, c]);
    expect(two.strokes).toHaveLength(2);
    expect(two.strokes[1]).toMatchObject({ kind: 'seg', p: b.ref, q: c.ref });
    expect(cancel(two.s).pending).toEqual([]);
  });
  test('a first click only pends', () => {
    const out = drawClick(initDraw('segment'), sn(0, 0), grey());
    expect(out.stroke).toBeUndefined();
    expect(out.state.pending).toHaveLength(1);
  });
});

describe('line', () => {
  test('two grid snaps make a periodic line, with no chaining', () => {
    const { s, strokes } = clicks(initDraw('line'), grey(), [sn(0, 0), sn(1, 1)]);
    expect(strokes).toHaveLength(1);
    expect(strokes[0].kind).toBe('line');
    expect(s.pending).toEqual([]);
  });
  test('a line the kernel would refuse (over 128 period crossings) is ignored', () => {
    // At snap ½: (0, 0) → (64, ½) runs 128 cells across per cell up: 128 + 1 crossings.
    const far: Snap = { ref: g(64, 0, [0, 2], [1, 2]), p: [64 * 300, 150] };
    const first = drawClick(initDraw('line'), sn(0, 0), grey());
    const second = drawClick(first.state, far, grey());
    expect(second.stroke).toBeUndefined();
    expect(second.state).toEqual(first.state);
    // 128 crossings exactly is fine, and builds.
    const edge: Snap = { ref: g(63, 0, [1, 2], [1, 2]), p: [63.5 * 300, 150] };
    const ok = drawClick(first.state, edge, grey());
    expect(ok.stroke?.kind).toBe('line');
    expect(() => buildArrangement(withStrokes(grey().geometry, [ok.stroke!]))).not.toThrow();
  });
  test('from any snap: the second click sets a lattice direction, and only one along a lattice direction counts', () => {
    const x: Snap = { ref: { k: 'x', a: 'a', b: 'b', near: [0.5, 0.5] }, p: [150, 150] };
    const first = drawClick(initDraw('line'), x, grey());
    expect(first.state.pending).toEqual([x]);
    const across = drawClick(first.state, sn(1, 0.5), grey());
    expect(across.stroke).toMatchObject({ kind: 'line', p: x.ref, dir: [1, 0] });
    const slope: Snap = { ref: { k: 'x', a: 'a', b: 'c', near: [1.5, 1] }, p: [450, 300] }; // 2 across, 1 up
    expect(drawClick(first.state, slope, grey()).stroke).toMatchObject({ dir: [2, 1] });
    const off: Snap = { ref: { k: 'x', a: 'a', b: 'c', near: [0.83, 0.62] }, p: [150 + 100, 150 + 37.3] };
    const none = drawClick(first.state, off, grey());
    expect(none.stroke).toBeUndefined();
    expect(none.state).toEqual(first.state);
    // a grid first click and an x-snap second click: a direction line through the grid point
    const g2 = drawClick(drawClick(initDraw('line'), sn(0, 0), grey()).state, x, grey());
    expect(g2.stroke).toMatchObject({ kind: 'line', p: sn(0, 0).ref, dir: [1, 1] });
  });
  test('snapsNear gridOnly (the line tool) contains no x-snaps', () => {
    const geom: Geometry = withStrokes(GREY_CUBE.geometry, [seg('u1', g(0, 0, [0, 1], [0, 1]), g(1, 1, [1, 2], [1, 2]))]);
    const r: Recipe = { version: 1, geometry: geom, snapDensity: 2, surface: DEFAULT_SURFACE };
    const arrangement = buildArrangement(geom);
    const b: Built = { geometry: geom, arrangement, snaps: intersectionSnapCandidates(geom, [[-300, -300], [600, 600]]), cellSymmetries: [], ms: 0 };
    expect(snapsNear(r, b, [150, 150], 200).some(s => s.ref.k === 'x')).toBe(true);
    const only = snapsNear(r, b, [150, 150], 200, { gridOnly: true });
    expect(only.length).toBeGreaterThan(0);
    expect(only.every(s => s.ref.k === 'g')).toBe(true);
  });
});

describe('circle', () => {
  test('centre then radius make an arc without from/to', () => {
    const { strokes, s } = clicks(initDraw('circle'), grey(), [sn(0.5, 0.5), sn(1, 0.5)]);
    expect(strokes).toHaveLength(1);
    const st = strokes[0] as Extract<Stroke, { kind: 'arc' }>;
    expect(st.kind).toBe('arc');
    expect(st.c).toEqual(sn(0.5, 0.5).ref);
    expect(st.r).toEqual(sn(1, 0.5).ref);
    expect(st.from).toBeUndefined();
    expect(st.to).toBeUndefined();
    expect(s.pending).toEqual([]);
  });
});

describe('arc', () => {
  const c = sn(0.5, 0.5), start = sn(1.5, 0.5);
  const drive = (end: Snap, degs: number[]): Extract<Stroke, { kind: 'arc' }> => {
    let s = initDraw('arc');
    for (const at of [c, start]) s = drawClick(s, at, grey()).state;
    for (const d of degs) s = drawMove(s, onCircle(c.p, 300, d));
    const out = drawClick(s, end, grey());
    return out.stroke as Extract<Stroke, { kind: 'arc' }>;
  };
  test('CCW moves: from = start, to = end', () => {
    const end = sn(0.5, 1.5);
    const st = drive(end, [20, 45, 70, 90]);
    expect(st).toMatchObject({ kind: 'arc', c: c.ref, r: start.ref, from: start.ref, to: end.ref });
  });
  test('CW moves swap from and to', () => {
    const end = sn(0.5, -0.5);
    const st = drive(end, [-20, -45, -70, -90]);
    expect(st).toMatchObject({ kind: 'arc', c: c.ref, r: start.ref, from: end.ref, to: start.ref });
  });
  test('the sweep accumulates across the ±180° wrap', () => {
    let s = initDraw('arc');
    for (const at of [c, start]) s = drawClick(s, at, grey()).state;
    for (const d of [60, 120, 170, 190, 250]) s = drawMove(s, onCircle(c.p, 300, d));
    expect(s.sweep).toBeCloseTo(250 * Math.PI / 180, 9);
    for (const d of [200, 150, 100]) s = drawMove(s, onCircle(c.p, 300, d));
    expect(s.sweep).toBeCloseTo(100 * Math.PI / 180, 9);
  });
  test('moves before the start is set change nothing', () => {
    const s = initDraw('arc');
    expect(drawMove(s, [1, 2])).toEqual(s);
    const s1 = drawClick(s, c, grey()).state;
    expect(drawMove(s1, [5, 5])).toEqual(s1);
  });
});

describe('degenerate clicks', () => {
  test('a zero-length segment is ignored', () => {
    const a = sn(0, 0);
    const first = drawClick(initDraw('segment'), a, grey());
    const again = drawClick(first.state, a, grey());
    expect(again.stroke).toBeUndefined();
    expect(again.state).toEqual(first.state);
  });
  test('a zero radius is ignored (circle and arc)', () => {
    const c = sn(0.5, 0.5);
    for (const tool of ['circle', 'arc'] as const) {
      const first = drawClick(initDraw(tool), c, grey());
      const again = drawClick(first.state, c, grey());
      expect(again.stroke).toBeUndefined();
      expect(again.state).toEqual(first.state);
    }
  });
  test('an arc end at the start angle is ignored', () => {
    const c = sn(0.5, 0.5), start = sn(1.5, 0.5);
    let s = initDraw('arc');
    for (const at of [c, start]) s = drawClick(s, at, grey()).state;
    s = drawMove(s, onCircle(c.p, 300, 30));
    const out = drawClick(s, sn(1, 0.5), grey()); // same angle, other radius
    expect(out.stroke).toBeUndefined();
    expect(out.state).toEqual(s);
  });
});

describe('guide flag', () => {
  test('G before drawing gives guide: true; otherwise none', () => {
    const g1 = clicks(toggleGuide(initDraw('segment')), grey(), [sn(0, 0), sn(1, 0)]);
    expect(g1.strokes[0].guide).toBe(true);
    const g0 = clicks(initDraw('segment'), grey(), [sn(0, 0), sn(1, 0)]);
    expect(g0.strokes[0].guide).toBeFalsy();
    expect(toggleGuide(toggleGuide(initDraw('segment'))).guide).toBe(false);
  });
});

describe('tool switch', () => {
  test('cancels a pending stroke and keeps the guide flag', () => {
    const s = toggleGuide(drawClick(initDraw('segment'), sn(0, 0), grey()).state);
    const t = setTool(s, 'arc');
    expect(t.tool).toBe('arc');
    expect(t.pending).toEqual([]);
    expect(t.guide).toBe(true);
  });
  test('erase and select take no clicks', () => {
    for (const tool of ['erase', 'select'] as const) {
      const s = initDraw(tool);
      const out = drawClick(s, sn(0, 0), grey());
      expect(out.stroke).toBeUndefined();
      expect(out.state).toEqual(s);
    }
  });
});

describe('ids and seq', () => {
  test('id is u<seq>, seq is nextSeq and strictly increasing', () => {
    const { strokes } = clicks(initDraw('segment'), grey(), [sn(0, 0), sn(1, 0), sn(1, 1), sn(0, 1)]);
    expect(strokes.map(s => s.seq)).toEqual([1, 2, 3]);
    expect(strokes.map(s => s.id)).toEqual(['u1', 'u2', 'u3']);
  });
  test('seq continues past what the recipe holds', () => {
    const r: Recipe = { ...grey(), geometry: { ...grey().geometry, erasures: [{ stroke: 'sk.v.0.0', near: [0, 0.5], seq: 7 }] } };
    const { strokes } = clicks(initDraw('segment'), r, [sn(0, 0), sn(1, 0)]);
    expect(strokes[0]).toMatchObject({ seq: 8, id: 'u8' });
  });
});

describe('id collisions', () => {
  test('a recipe that already holds u1 (unstamped) still gets a unique id', () => {
    const r = withStroke(grey(), seg('u1', g(0, 0, [0, 1], [0, 1]), g(0, 0, [1, 2], [0, 1])));
    const { strokes } = clicks(initDraw('segment'), r, [sn(0, 0), sn(0, 0.5)]);
    expect(strokes[0].seq).toBe(1);
    expect(strokes[0].id).not.toBe('u1');
  });
});

describe('built', () => {
  test('each tool stroke builds on the grey cube without notices', () => {
    const r = grey();
    const sets: [Parameters<typeof initDraw>[0], Snap[]][] = [
      ['segment', [sn(0, 0), sn(1, 1)]],
      ['line', [sn(0, 0), sn(0.5, 1)]],
      ['circle', [sn(0.5, 0.5), sn(1, 0.5)]],
      ['arc', [sn(0.5, 0.5), sn(1, 0.5), sn(0.5, 1)]],
    ];
    for (const [tool, ats] of sets) {
      const { strokes } = clicks(initDraw(tool), r, ats);
      expect(strokes, tool).toHaveLength(1);
      expect(noticesOf(r, strokes[0]), tool).toEqual([]);
    }
  });
  test('a CW arc builds and covers the swept side', () => {
    const c = sn(0.5, 0.5), start = sn(1, 0.5), end = sn(0.5, 0);
    let s = initDraw('arc');
    for (const at of [c, start]) s = drawClick(s, at, grey()).state;
    for (const d of [-30, -60, -90]) s = drawMove(s, onCircle(c.p, 150, d));
    const st = drawClick(s, end, grey()).stroke!;
    expect(noticesOf(grey(), st)).toEqual([]);
    const res = resolveStrokes(withStrokes(grey().geometry, [st])).resolved.find(x => x.stroke === st.id)!;
    const a = res.curves[0];
    if (a.kind !== 'arc') throw new Error('not an arc');
    expect(a.t1 - a.t0).toBeCloseTo(Math.PI / 2, 9);
    expect(a.t0).toBeCloseTo(-Math.PI / 2, 9); // CCW from the end (-90°) to the start (0°)
  });
});

describe('preview', () => {
  test('nothing before the first click', () => {
    expect(preview(initDraw('segment'), [10, 10], null)).toEqual([]);
  });
  test('segment and line: pending to the hover snap, else to the cursor', () => {
    for (const tool of ['segment', 'line'] as const) {
      const s = drawClick(initDraw(tool), sn(0, 0), grey()).state;
      expect(preview(s, [50, 60], null)).toEqual([{ kind: 'seg', a: [0, 0], b: [50, 60] }]);
      expect(preview(s, [50, 60], sn(1, 0))).toEqual([{ kind: 'seg', a: [0, 0], b: [300, 0] }]);
    }
  });
  test('circle and arc after the centre: the circle through the cursor', () => {
    for (const tool of ['circle', 'arc'] as const) {
      const s = drawClick(initDraw(tool), sn(0.5, 0.5), grey()).state;
      const [c] = preview(s, [150 + 40, 150 + 30], null);
      expect(c).toMatchObject({ kind: 'arc', c: [150, 150], t0: 0 });
      if (c.kind !== 'arc') throw new Error();
      expect(c.r).toBeCloseTo(50, 9);
      expect(c.t1).toBeCloseTo(2 * Math.PI, 9);
    }
  });
  test('arc after the start follows the signed sweep', () => {
    const c = sn(0.5, 0.5), start = sn(1.5, 0.5);
    let s = initDraw('arc');
    for (const at of [c, start]) s = drawClick(s, at, grey()).state;
    const ccw = drawMove(drawMove(s, onCircle(c.p, 300, 30)), onCircle(c.p, 300, 60));
    const [a] = preview(ccw, onCircle(c.p, 300, 60), null);
    if (a.kind !== 'arc') throw new Error();
    expect(a.t0).toBeCloseTo(0, 9);
    expect(a.t1).toBeCloseTo(Math.PI / 3, 9);
    const cw = drawMove(drawMove(s, onCircle(c.p, 300, -30)), onCircle(c.p, 300, -60));
    const [b] = preview(cw, onCircle(c.p, 300, -60), null);
    if (b.kind !== 'arc') throw new Error();
    expect(b.t0).toBeCloseTo(-Math.PI / 3, 9);
    expect(b.t1).toBeCloseTo(0, 9);
  });
});

describe('preview shows what commits', () => {
  test('circle preview uses the hover snap, else the cursor', () => {
    const s = drawClick(initDraw('circle'), sn(0.5, 0.5), grey()).state;
    const [h] = preview(s, [150 + 10, 150], sn(1, 0.5));
    if (h.kind !== 'arc') throw new Error();
    expect(h.r).toBeCloseTo(150, 9);
  });
  test('arc preview with a hover snap matches the committed stroke, CCW and CW', () => {
    const c = sn(0.5, 0.5), start = sn(1.5, 0.5);
    for (const [end, degs] of [[sn(0.5, 1.5), [30, 60]], [sn(0.5, -0.5), [-30, -60]], [sn(-0.5, 0.5), [60, 120, 170]]] as [Snap, number[]][]) {
      let s = initDraw('arc');
      for (const at of [c, start]) s = drawClick(s, at, grey()).state;
      for (const d of degs) s = drawMove(s, onCircle(c.p, 300, d));
      const [pv] = preview(s, onCircle(c.p, 300, degs[degs.length - 1]), end);
      const st = drawClick(s, end, grey()).stroke as Extract<Stroke, { kind: 'arc' }>;
      const res = resolveStrokes(withStrokes(grey().geometry, [st])).resolved.find(x => x.stroke === st.id)!.curves[0];
      if (pv.kind !== 'arc' || res.kind !== 'arc') throw new Error();
      const norm = (a: number): number => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      expect(norm(pv.t0)).toBeCloseTo(norm(res.t0), 9);
      expect(pv.t1 - pv.t0).toBeCloseTo(res.t1 - res.t0, 9);
      expect(pv.r).toBeCloseTo(res.r, 6);
    }
  });
});

describe('arc sweep across a lost cursor', () => {
  test('a pan gap re-seeds the angle and keeps the sweep sign', () => {
    const c = sn(0.5, 0.5), start = sn(1.5, 0.5);
    let s = initDraw('arc');
    for (const at of [c, start]) s = drawClick(s, at, grey()).state;
    s = drawMove(drawMove(s, onCircle(c.p, 300, 30)), onCircle(c.p, 300, 60));
    const before = s.sweep;
    s = dropCursor(s);
    expect(s.sweep).toBe(before);
    s = drawMove(s, onCircle(c.p, 300, 250)); // resumes far away: no jump
    expect(s.sweep).toBe(before);
    s = drawMove(s, onCircle(c.p, 300, 260));
    expect(s.sweep).toBeCloseTo(before + 10 * Math.PI / 180, 9);
  });
});

describe('curveOverflow', () => {
  const period = { O: [0, 0] as Vec2, A: [300, 0] as Vec2, B: [0, 300] as Vec2 };
  test('0 inside F; the reach beyond the box of F otherwise', () => {
    expect(curveOverflow([{ kind: 'seg', a: [10, 10], b: [290, 200] }], period)).toBe(0);
    // circle at the corner (300,300), r 212.13: reaches to 512.13 and 87.87
    const o = curveOverflow([{ kind: 'arc', c: [300, 300], r: 150 * Math.SQRT2, t0: 0, t1: 2 * Math.PI }], period);
    expect(o).toBeCloseTo(300 + 150 * Math.SQRT2 - 300, 6);
    expect(curveOverflow([], period)).toBe(0);
  });
});

// ---- Snaps end to end on a period that is not one cell (herringbone, repeat [4,4]) ----

const herring = (): Geometry => {
  const geom = starters.find(s => s.name === 'herringbone.json')!.geometry;
  return withStrokes(geom, [seg('base', g(0, 0, [0, 1], [0, 1]), g(1, 1, [1, 2], [1, 2]))]);
};
function builtOf(geometry: Geometry): Built {
  const arrangement = buildArrangement(geometry);
  const { O, A, B } = arrangement.domain;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]], ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  const snaps = intersectionSnapCandidates(geometry, [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]);
  return { geometry, arrangement, snaps, cellSymmetries: [], ms: 0 };
}
const copyCentre = (b: Built, i: number, j: number): Vec2 => {
  const { O, A, B } = b.arrangement.period;
  return [O[0] + (i + 0.5) * A[0] + (j + 0.5) * B[0], O[0 + 1] + (i + 0.5) * A[1] + (j + 0.5) * B[1]];
};
const refNums = (ref: SnapRef): number[] => ref.k === 'g' ? [ref.i, ref.j] : ref.near;
const refsOf = (s: Stroke): SnapRef[] => s.kind === 'arc' ? [s.c, s.r, ...(s.from ? [s.from] : []), ...(s.to ? [s.to] : [])] : 'dir' in s ? [s.p] : [s.p, s.q];

describe('snaps end to end (herringbone, period 4 cells)', () => {
  const geom = herring();
  const r: Recipe = { version: 1, geometry: geom, snapDensity: 2, surface: DEFAULT_SURFACE };
  const b = builtOf(geom);
  const { A, B } = b.arrangement.period;
  const R = 0.3 * Math.hypot(A[0], A[1]);
  const homeSnaps = snapsNear(r, b, copyCentre(b, 0, 0), R);
  const farSnaps = snapsNear(r, b, copyCentre(b, 40, -40), R);
  const homeG = homeSnaps.find(s => s.ref.k === 'g')!;
  const homeX = homeSnaps.find(s => s.ref.k === 'x' && Math.hypot(s.p[0] - homeG.p[0], s.p[1] - homeG.p[1]) > 20)!;
  const shifted = (h: Snap): Snap => farSnaps.find(s => s.ref.k === h.ref.k && Math.hypot(s.p[0] - (h.p[0] + 40 * A[0] - 40 * B[0]), s.p[1] - (h.p[1] + 40 * A[1] - 40 * B[1])) < 1e-6)!;

  test('the setup has both kinds of snap in both copies', () => {
    expect(homeG && homeX && shifted(homeG) && shifted(homeX)).toBeTruthy();
  });

  for (const [name, order] of [['grid then x', [0, 1]], ['x then grid (x-ref first point)', [1, 0]]] as const) {
    test(`the same segment through either copy gives equal refs within ±64: ${name}`, () => {
      const pick = (g0: Snap, x0: Snap): Snap[] => order.map(k => (k === 0 ? g0 : x0));
      const home = clicks(initDraw('segment'), r, pick(homeG, homeX)).strokes[0];
      const far = clicks(initDraw('segment'), r, pick(shifted(homeG), shifted(homeX))).strokes[0];
      expect(home.id).toBe(far.id);
      const hr = refsOf(home), fr = refsOf(far);
      expect(fr).toHaveLength(hr.length);
      hr.forEach((h, n) => {
        const f = fr[n];
        expect(f.k).toBe(h.k);
        if (h.k === 'g' && f.k === 'g') { expect([f.i, f.j, f.u, f.v]).toEqual([h.i, h.j, h.u, h.v]); }
        else if (h.k === 'x' && f.k === 'x') { expect([f.a, f.b]).toEqual([h.a, h.b]); }
        refNums(h).forEach((v, m) => expect(Math.abs(refNums(f)[m] - v)).toBeLessThanOrEqual(1e-9));
      });
      for (const ref of [...hr, ...fr]) for (const v of refNums(ref)) expect(Math.abs(v)).toBeLessThanOrEqual(64);
      // and it is what normalizeStroke makes of the raw clicks
      const raw: Stroke = { id: home.id, kind: 'seg', p: pick(shifted(homeG), shifted(homeX))[0].ref, q: pick(shifted(homeG), shifted(homeX))[1].ref, seq: home.seq };
      expect(normalizeStroke(r, raw)).toEqual(far);
    });
  }

  test('a segment starting on an x-snap resolves to the clicked points', () => {
    for (const [first, second] of [[homeX, homeG], [shifted(homeX), shifted(homeG)]]) {
      const st = clicks(initDraw('segment'), r, [first, second]).strokes[0];
      const res = resolveStrokes(withStrokes(geom, [st])).resolved.find(x => x.stroke === st.id)!;
      const e = res.curves[0];
      if (e.kind !== 'seg') throw new Error('not a seg');
      // The stroke is normalised: its points are the clicked ones up to a whole-period shift.
      const tol = b.arrangement.domain.tolMm;
      const d = [e.a[0] - first.p[0], e.a[1] - first.p[1]];
      const d2 = [e.b[0] - second.p[0], e.b[1] - second.p[1]];
      expect(Math.hypot(d[0] - d2[0], d[1] - d2[1])).toBeLessThanOrEqual(10 * tol);
      // the shift is a whole number of period copies
      const det = A[0] * B[1] - A[1] * B[0];
      const u = (d[0] * B[1] - d[1] * B[0]) / det, v = (A[0] * d[1] - A[1] * d[0]) / det;
      expect(Math.abs(u - Math.round(u))).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(v - Math.round(v))).toBeLessThanOrEqual(1e-6);
    }
    // and with no shift needed (home copy) the points are the clicked ones exactly
    const st = clicks(initDraw('segment'), r, [homeX, homeG]).strokes[0];
    const e = resolveStrokes(withStrokes(geom, [st])).resolved.find(x => x.stroke === st.id)!.curves[0];
    if (e.kind !== 'seg') throw new Error('not a seg');
    const tol = b.arrangement.domain.tolMm;
    expect(Math.hypot(e.a[0] - homeX.p[0], e.a[1] - homeX.p[1])).toBeLessThanOrEqual(tol);
    expect(Math.hypot(e.b[0] - homeG.p[0], e.b[1] - homeG.p[1])).toBeLessThanOrEqual(tol);
  });
});
