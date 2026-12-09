import { describe, expect, test } from 'vitest';
import { DEFAULT_SURFACE } from '../../src/editor/surface';
import { curveMid, hitEdge, type EdgeHit } from '../../src/editor/hit';
import type { Built } from '../../src/editor/kernelClient';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { failedRepeat, presentRepeat, requestRepeat, retryRepeat, setRepeat, setSkeleton, setSnapDensity } from '../../src/editor/skeletonEdits';
import { createHistory } from '../../src/editor/history';
import { eraseEdge } from '../../src/editor/tools/erase';
import { setRole } from '../../src/editor/tools/select';
import { length as curveLength, pointAt, type Curve } from '../../src/kernel/curves';
import { erasureSpans, nearCurve } from '../../src/kernel/instantiate';
import {
  buildArrangement, fromLattice, locateFace, normalizeSeq, toLattice, validateGeometry,
  type Arrangement, type Geometry, type LatticeType, type Rat, type SnapRef, type Vec2,
} from '../../src/kernel';
import { starters } from './starters';

const geomOf = (name: string): Geometry => starters.find(s => s.name === name)!.geometry;
const recipeOf = (geometry: Geometry): Recipe => ({ version: 1, geometry, snapDensity: 2, surface: DEFAULT_SURFACE });
const starter = (name: string): Recipe => recipeOf(geomOf(name));
const builtOf = (r: Recipe): Built => ({ geometry: r.geometry, arrangement: buildArrangement(r.geometry), snaps: [], cellSymmetries: [], ms: 0 });
const ok = (x: { recipe: Recipe } | { error: string }): Recipe => {
  if ('error' in x) throw new Error(`unexpected error ${x.error}`);
  return x.recipe;
};
const grow = (r: Recipe, n: number, m: number): Recipe => ok(setRepeat(r, n, m, builtOf(r)));

// ---------------------------------------------------------------------------------------------
// Per-cell geometry: the arrangement is compared edge by edge and face by face, in every cell.

const TOL = 1e-5; // × min cell edge, mm

function cellMm(g: Geometry): number {
  const [w, h] = g.skeleton.cellMm;
  return Math.min(w, h);
}

/** Points on every real planar edge: a quarter, half and three quarters along. */
function edgeSamples(arr: Arrangement): { p: Vec2; edge: number }[] {
  const out: { p: Vec2; edge: number }[] = [];
  arr.planar.edges.forEach((e, id) => {
    if (e.virtual) return;
    const c = e.curve;
    const [t0, t1] = c.kind === 'seg' ? [0, 1] : [c.t0, c.t1];
    for (const f of [0.25, 0.5, 0.75]) out.push({ p: pointAt(c, t0 + f * (t1 - t0)), edge: id });
  });
  return out;
}

/** The torus edge (and its role) of the real planar edge through p, any period copy; null if none. */
function edgeAt(arr: Arrangement, p: Vec2, d: number): { role: string } | null {
  const torusOf = new Map<number, number>();
  for (const e of arr.torus.edges) for (const pc of e.pieces) torusOf.set(pc.edge, e.id);
  for (let id = 0; id < arr.planar.edges.length; id++) {
    const e = arr.planar.edges[id];
    if (e.virtual || !nearCurve(e.curve, p, d, arr.period)) continue;
    const te = torusOf.get(id);
    return { role: te === undefined ? 'joint' : arr.classified.edgeRoles[te] };
  }
  return null;
}

const shift = (g: Geometry, p: Vec2, k: number, l: number): Vec2 => {
  const q = fromLattice(g.skeleton, [k, l]);
  return [p[0] + q[0], p[1] + q[1]];
};

/**
 * `next` (repeat grown by whole multiples) holds, in every one of its cells, exactly the old
 * arrangement: every new edge lies on an old edge with the same role, every old edge (in every old
 * copy inside the new period) lies on a new edge, and points inside faces sit in faces of the same area.
 */
function expectSameCells(oldG: Geometry, nextG: Geometry): void {
  const a0 = buildArrangement(oldG), a1 = buildArrangement(nextG);
  const d = TOL * cellMm(oldG);
  const [N, M] = oldG.repeat, [n, m] = nextG.repeat;
  for (const s of edgeSamples(a1)) {
    const o = edgeAt(a0, s.p, d);
    expect(o, `new edge at ${s.p} has no old edge`).not.toBeNull();
    expect(edgeAt(a1, s.p, d)!.role).toBe(o!.role);
  }
  for (const s of edgeSamples(a0)) {
    for (let k = 0; k < n; k += N) for (let l = 0; l < m; l += M) {
      const p = shift(oldG, s.p, k, l);
      const e = edgeAt(a1, p, d);
      expect(e, `old edge at ${s.p} missing in copy (${k},${l})`).not.toBeNull();
      expect(e!.role).toBe(edgeAt(a0, s.p, d)!.role);
    }
  }
  const areaAt = (arr: Arrangement, p: Vec2): number | null => {
    const f = locateFace(arr, p);
    return f < 0 ? null : arr.torus.faces[f].areaMm2;
  };
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    for (const [u, v] of [[0.13, 0.17], [0.5, 0.5], [0.81, 0.29], [0.37, 0.77]]) {
      const p = fromLattice(nextG.skeleton, [i + u, j + v]);
      if (edgeAt(a0, p, 1e-3 * cellMm(oldG)) !== null) continue; // on an edge: no one face
      const before = areaAt(a0, p), after = areaAt(a1, p);
      if (before === null || after === null) continue;
      // a face wrapping the old period is that many faces' worth larger on the new one
      expect(after / before).toBeCloseTo(Math.round(after / before), 6);
    }
  }
  const scale = (n / N) * (m / M);
  const sum = (arr: Arrangement): number => arr.torus.faces.reduce((s, f) => s + f.areaMm2, 0);
  expect(sum(a1)).toBeCloseTo(sum(a0) * scale, 3);
}

const refPoints = (g: Geometry): Vec2[] => {
  const pts: Vec2[] = [];
  const add = (r: SnapRef | undefined): void => {
    if (!r) return;
    pts.push(r.k === 'g' ? [r.i + r.u[0] / r.u[1], r.j + r.v[0] / r.v[1]] : r.near);
  };
  for (const s of g.strokes) {
    if (s.kind === 'arc') { add(s.c); add(s.r); add(s.from); add(s.to); } else { add(s.p); if (!('dir' in s)) add(s.q); }
  }
  for (const e of g.erasures) pts.push(e.near);
  for (const x of g.roles) pts.push(x.at.near);
  return pts;
};
const withinRange = (g: Geometry): boolean => refPoints(g).every(p => Math.abs(p[0]) <= 64 && Math.abs(p[1]) <= 64);

// ---------------------------------------------------------------------------------------------

describe('setSkeleton', () => {
  test('every combination is valid: each output over lattice × rotation × drop × repeat 1..4 passes validateGeometry', () => {
    const lattices: LatticeType[] = ['square', 'triangle', 'hexagon'];
    const rotations = [0, 30, 45] as const;
    const drops: Rat[] = [[0, 1], [1, 2], [1, 3]];
    let outputs = 0;
    for (const base of [GREY_CUBE, { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, cellMm: [300, 170] as [number, number] } } }, starter('running-bond.json'), starter('modular.json')]) {
      for (let n = 1; n <= 4; n++) for (let m = 1; m <= 4; m++) {
        const r: Recipe = { ...base, geometry: { ...base.geometry, repeat: [n, m] } };
        for (const lattice of lattices) for (const rotationDeg of rotations) for (const drop of drops) {
          const outs = [setSkeleton(r, { lattice, rotationDeg, drop })];
          const a = setSkeleton(r, { lattice });
          if ('recipe' in a) {
            const b = setSkeleton(a.recipe, { rotationDeg });
            outs.push(b);
            if ('recipe' in b) outs.push(setSkeleton(b.recipe, { drop }));
          }
          for (const o of outs) {
            if (!('recipe' in o)) continue;
            outputs++;
            expect(() => validateGeometry(o.recipe.geometry)).not.toThrow();
          }
        }
      }
    }
    expect(outputs).toBeGreaterThan(1000);
  });

  test('lattice switch: running bond → hexagon gives drop [0,1] and rotation 0', () => {
    const r = starter('running-bond.json');
    expect(r.geometry.skeleton.drop).toEqual([1, 2]);
    const s = ok(setSkeleton(r, { lattice: 'hexagon' })).geometry.skeleton;
    expect(s.lattice).toBe('hexagon');
    expect(s.drop).toEqual([0, 1]);
    expect(s.rotationDeg).toBe(0);
    expect(s.cellMm[0]).toBe(s.cellMm[1]);
    expect(s.intervals).toBeUndefined();
  });

  test('aspect snap: square 45° with 300 × 170 gives 300 × 150 (2:1); 300 × 225 is 4:3 and kept', () => {
    const at = (w: number, h: number): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, cellMm: [w, h] } } });
    expect(ok(setSkeleton(at(300, 170), { rotationDeg: 45 })).geometry.skeleton.cellMm).toEqual([300, 150]);
    expect(ok(setSkeleton(at(300, 225), { rotationDeg: 45 })).geometry.skeleton.cellMm).toEqual([300, 225]);
    const rotated = ok(setSkeleton(at(300, 300), { rotationDeg: 45 }));
    expect(ok(setSkeleton(rotated, { cellMm: [300, 170] })).geometry.skeleton.cellMm).toEqual([300, 150]);
  });

  test('drawing survives a skeleton change: octagon-dot at 400 × 400 builds with no notices, same hash', () => {
    const r = starter('octagon-dot.json');
    const next = ok(setSkeleton(r, { cellMm: [400, 400] }));
    const a = buildArrangement(next.geometry);
    expect(a.notices).toEqual([]);
    expect(a.hash).toBe(buildArrangement(r.geometry).hash);
  });

  test('lattice switch under a drawing: octagon-dot → triangle builds; lost strokes are notices; non-empty', () => {
    const next = ok(setSkeleton(starter('octagon-dot.json'), { lattice: 'triangle' }));
    const a = buildArrangement(next.geometry);
    expect(a.notices.length).toBeGreaterThan(0);
    expect(a.torus.faces.length).toBeGreaterThan(0);
    expect(a.torus.edges.length).toBeGreaterThan(0);
  });

  test('bad input: cell 0 is an error and the recipe is unchanged', () => {
    const r = starter('octagon-dot.json');
    const before = JSON.stringify(r);
    const out = setSkeleton(r, { cellMm: [0, 300] });
    expect('error' in out && out.error).toBe('size-invalid');
    expect(JSON.stringify(r)).toBe(before);
  });

  test('no-op: the same values give the same recipe object', () => {
    const r = starter('running-bond.json');
    expect(ok(setSkeleton(r, { cellMm: [...r.geometry.skeleton.cellMm] as [number, number] }))).toBe(r);
    expect(ok(setSkeleton(r, { lattice: 'square' }))).toBe(r);
  });
});

describe('setSnapDensity', () => {
  test('sets the density; the same density is the same recipe', () => {
    expect(setSnapDensity(GREY_CUBE, 3).snapDensity).toBe(3);
    expect(setSnapDensity(GREY_CUBE, 2)).toBe(GREY_CUBE);
  });
});

describe('setRepeat', () => {
  test('repeat shrink: basketweave 4×4 → 2×2 builds and every ref is within ±64', () => {
    const next = ok(setRepeat(starter('basketweave.json'), 2, 2));
    expect(next.geometry.repeat).toEqual([2, 2]);
    expect(() => buildArrangement(next.geometry)).not.toThrow();
    expect(withinRange(next.geometry)).toBe(true);
    expect(next.geometry.erasures.every(e => /^sk\.[a-z]+\.[01]\.[01]$/.test(e.stroke))).toBe(true);
  });

  test('range and no-op', () => {
    expect(setRepeat(GREY_CUBE, 7, 1, builtOf(GREY_CUBE))).toEqual({ error: 'repeat-range' });
    expect(ok(setRepeat(GREY_CUBE, 6, 5, builtOf(GREY_CUBE))).geometry.repeat).toEqual([6, 5]);
    expect(setRepeat(GREY_CUBE, 0, 1)).toEqual({ error: 'repeat-range' });
    expect(setRepeat(GREY_CUBE, 1.5, 1)).toEqual({ error: 'repeat-range' });
    expect(ok(setRepeat(GREY_CUBE, 1, 1))).toBe(GREY_CUBE);
  });

  test('growing needs the current build: missing or stale is { error: stale }; shrinking does not', () => {
    const r = starter('octagon-dot.json');
    expect(setRepeat(r, 2, 2)).toEqual({ error: 'stale' });
    expect(setRepeat(r, 2, 2, builtOf(GREY_CUBE))).toEqual({ error: 'stale' });
    expect('recipe' in setRepeat(r, 2, 2, builtOf(r))).toBe(true);
    const big = grow(r, 2, 2);
    expect('recipe' in setRepeat(big, 1, 1)).toBe(true);
  });

  test('octagon-dot 1×1 → 2×2: four times the pieces, and every cell holds the original arrangement', () => {
    const r = starter('octagon-dot.json');
    const next = grow(r, 2, 2);
    const a0 = buildArrangement(r.geometry), a1 = buildArrangement(next.geometry);
    expect(a1.notices).toEqual([]);
    expect(a1.torus.faces.length).toBe(4 * a0.torus.faces.length);
    expect(a1.classified.physicalPieces.length).toBe(4 * a0.classified.physicalPieces.length);
    expect(new Set(next.geometry.strokes.map(s => s.id)).size).toBe(next.geometry.strokes.length);
    expectSameCells(r.geometry, next.geometry);
  });

  test('octagon-dot 2×2, then erase one joint in cell (1,0): only that cell changes', () => {
    const r = grow(starter('octagon-dot.json'), 2, 2);
    const arr = buildArrangement(r.geometry);
    const sk = r.geometry.skeleton;
    // the NE side of the dot at corner (1,0): (1.29, 0) – (1, 0.29), inside cell (1,0)
    const h = (1 - Math.SQRT1_2) / 2;
    const p = fromLattice(sk, [1 + h, h]);
    const hit = hitEdge(arr, r, p, 5) as EdgeHit;
    expect(hit?.kind).toBe('edge');
    const next = eraseEdge(r, hit);
    const after = buildArrangement(next.geometry);
    expect(after.notices).toEqual([]);
    const d = TOL * cellMm(r.geometry);
    for (const s of edgeSamples(after)) expect(edgeAt(arr, s.p, d), 'an edge appeared').not.toBeNull();
    const gone = edgeSamples(arr).filter(s => edgeAt(after, s.p, d) === null);
    expect(gone.length).toBeGreaterThan(0);
    for (const s of gone) {
      const q = toLattice(sk, s.p);
      const x = ((q[0] % 2) + 2) % 2, y = ((q[1] % 2) + 2) % 2;
      expect(x >= 1 - 1e-9 && x <= 2 + 1e-9 && y >= -1e-9 && y <= 1 + 1e-9, `removed edge at ${q} lies outside cell (1,0)`).toBe(true);
    }
    // the same joint in cell (0,0) is still there
    expect(edgeAt(after, fromLattice(sk, [h, h]), d)).not.toBeNull();
  });

  test('grow then shrink back: the build equals the original\'s', () => {
    for (const name of ['octagon-dot.json', 'fish-scale.json', 'centre-triangle.json', 'running-bond.json']) {
      const r = starter(name);
      for (const [n, m] of [[2, 1], [1, 2], [2, 2], [3, 3]]) {
        const back = ok(setRepeat(grow(r, n, m), 1, 1));
        expect(buildArrangement(back.geometry), `${name} ${n}×${m}`).toEqual(buildArrangement(r.geometry));
      }
    }
  });

  test('erasures in the grown copy sit at edge interior midpoints, never at span boundaries', () => {
    for (const name of ['octagon-dot.json', 'fish-scale.json', 'trihex.json']) {
      const r = starter(name);
      const [N, M] = r.geometry.repeat;
      const next = grow(r, Math.min(4, 2 * N), Math.min(4, 2 * M));
      const spans = erasureSpans(next.geometry);
      expect(spans.length).toBe(next.geometry.erasures.length);
      next.geometry.erasures.forEach((e, k) => {
        const span = spans[k] as Curve;
        expect(span, `${name} erasure ${k}`).not.toBeNull();
        // the span lies on the stroke's own copy; near may name any period copy of it
        const sk = next.geometry.skeleton;
        const [n, m] = next.geometry.repeat;
        const ln = toLattice(sk, curveMid(span));
        const wrap = (x: number, p: number): number => x - p * Math.round(x / p);
        const off = [e.near[0] - ln[0] - wrap(e.near[0] - ln[0], n), e.near[1] - ln[1] - wrap(e.near[1] - ln[1], m)];
        const near = fromLattice(sk, [e.near[0] - off[0], e.near[1] - off[1]]);
        const mid = curveMid(span);
        const len = curveLength(span);
        const ends = span.kind === 'seg' ? [span.a, span.b] : [pointAt(span, span.t0), pointAt(span, span.t1)];
        expect(Math.hypot(near[0] - mid[0], near[1] - mid[1])).toBeLessThan(1e-6 * cellMm(r.geometry));
        for (const q of ends) expect(Math.hypot(near[0] - q[0], near[1] - q[1])).toBeGreaterThan(0.25 * Math.min(len, cellMm(r.geometry)));
      });
    }
  });

  test('every starter grown ×2 (raw and seq-normalised) keeps every cell', () => {
    for (const s of starters) {
      for (const geometry of [s.geometry, normalizeSeq(s.geometry)]) {
        const r = recipeOf(geometry);
        const [N, M] = geometry.repeat;
        if (2 * N > 4 && 2 * M > 4) continue;
        const next = grow(r, Math.min(4, 2 * N > 4 ? N : 2 * N), Math.min(4, 2 * M > 4 ? M : 2 * M));
        expect(withinRange(next.geometry), s.name).toBe(true);
        expectSameCells(geometry, next.geometry);
      }
    }
  });

  test('later edits across cells keep their order: a stroke drawn after an erasure in a grown copy', () => {
    // A user stroke (seq 1) across the cell, its middle erased (seq 2), then a later stroke (seq 3)
    // crossing the erased span: the erased span must not come back or split in any copy.
    const g = (i: number, j: number, u: Rat, v: Rat): SnapRef => ({ k: 'g', i, j, u, v });
    let r: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, strokes: [
      { id: 'u1', kind: 'seg', p: g(0, 0, [0, 1], [1, 2]), q: g(0, 0, [1, 1], [1, 2]), seq: 1 },
    ] } };
    r = { ...r, geometry: { ...r.geometry, erasures: [{ stroke: 'u1', near: [0.25, 0.5], seq: 2 }] } };
    r = { ...r, geometry: { ...r.geometry, strokes: [...r.geometry.strokes, { id: 'u3', kind: 'seg', p: g(0, 0, [1, 2], [0, 1]), q: g(0, 0, [1, 2], [1, 1]), seq: 3 }] } };
    const next = grow(r, 2, 2);
    expect(next.geometry.erasures.every(e => e.seq === 2)).toBe(true);
    expectSameCells(r.geometry, next.geometry);
  });

  test('roles are copied per cell', () => {
    const r0 = starter('octagon-dot.json');
    const arr = buildArrangement(r0.geometry);
    const dot = arr.torus.edges.filter(e => e.strokes.includes('dot.ne')).map(e => e.id);
    const r = setRole(r0, arr, dot, 'groove');
    expect(r.geometry.roles.length).toBe(1);
    const next = grow(r, 2, 2);
    expect(next.geometry.roles.length).toBe(4);
    const a1 = buildArrangement(next.geometry);
    expect(a1.notices).toEqual([]);
    expect(a1.classified.edgeRoles.filter(x => x === 'groove').length).toBe(4 * buildArrangement(r.geometry).classified.edgeRoles.filter(x => x === 'groove').length);
    expectSameCells(r.geometry, next.geometry);
  });

  test('mixed (one count up, one down) and a non-multiple growth build', () => {
    const r = grow(starter('octagon-dot.json'), 2, 1);
    const mixed = ok(setRepeat(r, 1, 2, builtOf(r)));
    expect(mixed.geometry.repeat).toEqual([1, 2]);
    expect(buildArrangement(mixed.geometry).notices).toEqual([]);
    expectSameCells(starter('octagon-dot.json').geometry, mixed.geometry);
    const odd = ok(setRepeat(r, 3, 1, builtOf(r)));
    expect(() => buildArrangement(odd.geometry)).not.toThrow();
    expect(withinRange(odd.geometry)).toBe(true);
  });
});

describe('repeat retry', () => {
  test('stale waits for the build of the present recipe, once; a newer request replaces it', () => {
    const r = starter('octagon-dot.json');
    const first = requestRepeat(r, 2, 1, null);
    expect(first).toEqual({ result: null, pending: { n: 2, m: 1, base: r } });
    expect(first.pending!.base).toBe(r);
    const newer = requestRepeat(r, 2, 2, builtOf(GREY_CUBE));
    expect(newer.pending).toEqual({ n: 2, m: 2, base: r });
    expect(retryRepeat(newer.pending, r, builtOf(GREY_CUBE))).toEqual({ result: null, pending: newer.pending });
    const done = retryRepeat(newer.pending, r, builtOf(r));
    expect(done.pending).toBeNull();
    expect(ok(done.result!).geometry.repeat).toEqual([2, 2]);
    expect(retryRepeat(null, r, builtOf(r))).toEqual({ result: null, pending: null });
    const shrink = requestRepeat(ok(done.result!), 1, 1, null);
    expect(shrink.pending).toBeNull();
    expect(ok(shrink.result!).geometry.repeat).toEqual([1, 1]);
    expect(requestRepeat(r, 9, 1, null)).toEqual({ result: { error: 'repeat-range' }, pending: null });
  });

  test('undo before the build lands: nothing is applied and redo survives', () => {
    const h = createHistory(GREY_CUBE);
    h.commit(starter('octagon-dot.json'));
    const req = requestRepeat(h.present(), 2, 2, builtOf(GREY_CUBE)); // its build is still in flight
    expect(req.pending).not.toBeNull();
    h.undo();
    expect(presentRepeat(req.pending, h.present())).toBeNull(); // the sidebar syncs after the undo
    // Even unsynced, a build of the undone-to recipe never applies it.
    const late = retryRepeat(req.pending, h.present(), builtOf(h.present()));
    expect(late).toEqual({ result: null, pending: null });
    expect(h.canRedo()).toBe(true);
    expect(h.present()).toBe(GREY_CUBE);
  });

  test('an edit before the build lands: nothing is applied to the new recipe', () => {
    const r = starter('octagon-dot.json');
    const req = requestRepeat(r, 2, 1, null);
    const edited = setSnapDensity(r, 4);
    expect(presentRepeat(req.pending, edited)).toBeNull();
    expect(retryRepeat(req.pending, edited, builtOf(edited))).toEqual({ result: null, pending: null });
    // An equal recipe that is not the same history entry is a different present too.
    const again = { ...r };
    expect(retryRepeat(req.pending, again, builtOf(again))).toEqual({ result: null, pending: null });
    expect(presentRepeat(req.pending, r)).toBe(req.pending);
  });

  test('a failed build of the base drops it; a failure of an older build leaves it waiting', () => {
    const r = starter('octagon-dot.json');
    const req = requestRepeat(r, 2, 1, builtOf(GREY_CUBE));
    expect(failedRepeat(req.pending, r, GREY_CUBE.geometry)).toBe(req.pending);
    expect(failedRepeat(req.pending, r, r.geometry)).toBeNull();
    expect(failedRepeat(req.pending, GREY_CUBE, GREY_CUBE.geometry)).toBeNull(); // present moved on
    expect(failedRepeat(null, r, r.geometry)).toBeNull();
  });

  test('a request on a recipe whose build already failed does not wait', () => {
    const r = starter('octagon-dot.json');
    expect(requestRepeat(r, 2, 1, builtOf(GREY_CUBE), r.geometry)).toEqual({ result: null, pending: null });
    expect(requestRepeat(r, 2, 1, builtOf(GREY_CUBE), GREY_CUBE.geometry).pending).toEqual({ n: 2, m: 1, base: r });
  });
});

// ---------------------------------------------------------------------------------------------
// Fix round 1

const gr = (i: number, j: number, u: Rat, v: Rat): SnapRef => ({ k: 'g', i, j, u, v });

/**
 * Every real edge (sampled) with its lattice x strictly inside cell column 0 is in both arrangements,
 * with the same role. `lossOnly`: only that a's column-0 edges are all in b (a kept stroke that spans
 * into removed cells brings its removed part back into the kept cells, so b may have more).
 */
function expectSameCell0(aG: Geometry, bG: Geometry, lossOnly = false): void {
  const a = buildArrangement(aG), b = buildArrangement(bG);
  const d = TOL * cellMm(aG);
  const inCell0 = (g: Geometry, p: Vec2): boolean => {
    const q = toLattice(g.skeleton, p);
    const x = q[0] - g.repeat[0] * Math.floor(q[0] / g.repeat[0]);
    return x > 1e-6 && x < 1 - 1e-6;
  };
  for (const [from, to, g] of (lossOnly ? [[a, b, aG]] : [[a, b, aG], [b, a, bG]]) as [Arrangement, Arrangement, Geometry][]) {
    for (const s of edgeSamples(from)) {
      if (!inCell0(g, s.p)) continue;
      const e = edgeAt(to, s.p, d);
      expect(e, `cell-0 edge at ${toLattice(g.skeleton, s.p)} missing`).not.toBeNull();
      expect(e!.role).toBe(edgeAt(from, s.p, d)!.role);
    }
  }
}

describe('fix round 1', () => {
  test('shrink keeps a stroke redrawn in the same place over an erased span', () => {
    const line = (id: string, seq: number) => ({ id, kind: 'seg' as const, p: gr(0, 0, [0, 1], [1, 2]), q: gr(2, 0, [0, 1], [1, 2]), seq });
    const r: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, repeat: [2, 1], strokes: [line('a', 1), line('b', 3)], erasures: [{ stroke: 'a', near: [0.5, 0.5], seq: 2 }] } };
    expect(buildArrangement(r.geometry).notices).toEqual([]);
    const small = ok(setRepeat(r, 1, 1));
    expect(small.geometry.strokes.map(s => s.id)).toEqual(['a', 'b']);
    expectSameCells(small.geometry, r.geometry);
    expectSameCell0(r.geometry, small.geometry);
  });

  test('shrink retargets the erasures of a dropped translate to the stroke it duplicates', () => {
    // 2×1 octagon-dot; erase the cell-0 side of the dot at corner (1,0), drawn by the copy dot.nw+1.0
    const r = grow(starter('octagon-dot.json'), 2, 1);
    const arr = buildArrangement(r.geometry);
    const h = (1 - Math.SQRT1_2) / 2;
    const hit = hitEdge(arr, r, fromLattice(r.geometry.skeleton, [1 - h, h]), 5) as EdgeHit;
    expect(hit.strokes).toContain('dot.nw+1.0');
    const edited = eraseEdge(r, hit);
    const small = ok(setRepeat(edited, 1, 1));
    expect(small.geometry.strokes.some(s => s.id === 'dot.nw+1.0')).toBe(false);
    expect(small.geometry.erasures.filter(e => e.stroke === 'dot.nw')).not.toHaveLength(0);
    expect(buildArrangement(small.geometry).notices).toEqual([]);
    expectSameCell0(edited.geometry, small.geometry);
    // and a plain grow → shrink round trip still drops the copies' own erasures
    expect(buildArrangement(ok(setRepeat(r, 1, 1)).geometry)).toEqual(buildArrangement(starter('octagon-dot.json').geometry));
  });

  test('shrink keeps a deliberate stroke that is a translate on the new period only (newer seq)', () => {
    // fix round 2, the re-reviewer's P1: b = a shifted by (1,0), drawn after a's erasure, redraws
    // part of cell 0 over the erased span; 1×1 makes it a translate of a, but it is the user's
    const a = { id: 'a', kind: 'seg' as const, p: gr(0, 0, [1, 2], [1, 2]), q: gr(1, 0, [4, 5], [1, 2]), seq: 1 };
    const b = { id: 'b', kind: 'seg' as const, p: gr(1, 0, [1, 2], [1, 2]), q: gr(2, 0, [4, 5], [1, 2]), seq: 3 };
    const r: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, repeat: [2, 1], strokes: [a, b], erasures: [{ stroke: 'a', near: [0.65, 0.5], seq: 2 }] } };
    expect(buildArrangement(r.geometry).notices).toEqual([]);
    const small = ok(setRepeat(r, 1, 1));
    expect(small.geometry.strokes.map(s => s.id)).toEqual(['a', 'b']);
    // nothing drawn in cell 0 is lost (b's removed-cell part, [1.5, 2], wraps onto [0.5, 1] and
    // covers the rest of a's erased span: a spanning stroke is kept whole)
    expectSameCell0(r.geometry, small.geometry, true);
  });

  test('growth of a seg longer than the period keeps its erasure (and role) in every cell', () => {
    const s = { id: 'u1', kind: 'seg' as const, p: gr(0, 0, [0, 1], [1, 2]), q: gr(1, 0, [1, 2], [1, 2]), seq: 1 };
    const r: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, strokes: [s], erasures: [{ stroke: 'u1', near: [0.25, 0.5], seq: 2 }], roles: [{ at: { stroke: 'u1', near: [0.75, 0.5], seq: 3 }, role: 'groove' }] } };
    const a0 = buildArrangement(r.geometry);
    expect(a0.notices).toEqual([]);
    for (const [n, m] of [[2, 1], [1, 2], [2, 2], [4, 1]]) {
      const next = grow(r, n, m);
      expect(buildArrangement(next.geometry).notices, `${n}×${m}`).toEqual([]);
      expectSameCells(r.geometry, next.geometry);
      expect(buildArrangement(ok(setRepeat(next, 1, 1)).geometry)).toEqual(a0);
    }
  });
});
