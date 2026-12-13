// The kernel's whole public surface. Later plans import only from here.
//
// buildArrangement runs the pipeline: validate the recipe's shape → instantiate (strokes,
// erasures, clipping to F) → buildPlanar → glue (torus) → classify (roles, pieces, symmetry) →
// varietyHash. Only structurally invalid input throws, always a GeometryError; everything
// recoverable is a notice. The result is JSON-lossless (finite numbers, no −0) and deterministic.

import { classify, type Classified } from './classes';
import type { Curve } from './curves';
import { GeometryError } from './errors';
import { faceRefOwners } from './faceRefs';
import { varietyHash } from './hash';
import { instantiate, resolveStrokes, strokeMeets, strokePoints, translatesNear, type Domain } from './instantiate';
import { findRectPeriod, latticeBasis, periodTooLarge, periodVectors, toLattice } from './lattice';
import { buildPlanar, type Planar } from './planar';
import { glue, locateFace as locateTorusFace, type Torus } from './torus';
import type { FaceRef, Geometry, SnapRef, Vec2 } from './types';
import { MAX_LATTICE_COORD, validateFaceRefs, validateGeometry } from './validate';

export type * from './types';
export type { Arc, Curve, Seg } from './curves';
export type { HalfEdge, PEdge, PFace, Planar, PVertex } from './planar';
export type { Torus, TorusEdge, TorusFace } from './torus';
export type { Classified, PhysicalPiece, Symmetry } from './classes';
export type { Domain } from './instantiate';
export { gridSnapCandidates, resolveGridSnap } from './snaps';
export { skeletonStrokes } from './skeleton';
export { latticeBasis, periodVectors, lift, fromLattice, toLattice, rectPeriod, findRectPeriod, MAX_REPEAT } from './lattice';
export { isSliver, SLIVER_MIN_WIDTH_MM } from './guards';
export { GeometryError } from './errors';
export { validateGeometry } from './validate';

export interface SnapPoint { ref: SnapRef; p: Vec2 } // p in mm
export interface Arrangement {
  period: { A: Vec2; B: Vec2; O: Vec2 };
  // The fundamental parallelogram F = O + [0,1]·A + [0,1]·B with the tolerances the build used
  // (tolMm, flatMm, minCellMm): what locateFace needs. Plain numbers, JSON- and clone-safe.
  domain: Domain;
  // The rectangular texture period (findRectPeriod); null when none exists within the search range.
  // Over 64 cells, or null, comes with a notice: the baker (plan 3) decides what to do with it.
  rect: { wMm: number; hMm: number; cells: number } | null;
  planar: Planar; torus: Torus; classified: Classified;
  guides: Curve[]; // resolved guide curves (one period, unclipped), for dashed drawing
  hash: string; notices: string[];
}

/** The notice of an arrangement with no rectangular texture period (rect null). */
export const NO_RECT_NOTICE = 'no rectangular texture period within search range';

const TOL_REL = 1e-6; // tolMm = TOL_REL·min(|a|, |b|), as everywhere in the kernel

/** −0 → 0 throughout a freshly built value (JSON drops the sign of zero; toEqual does not). */
function stripNegZero(x: unknown): void {
  if (Array.isArray(x)) {
    for (let i = 0; i < x.length; i++) {
      if (Object.is(x[i], -0)) x[i] = 0;
      else if (x[i] !== null && typeof x[i] === 'object') stripNegZero(x[i]);
    }
  } else if (x !== null && typeof x === 'object') {
    const o = x as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      if (Object.is(o[k], -0)) o[k] = 0;
      else if (o[k] !== null && typeof o[k] === 'object') stripNegZero(o[k]);
    }
  }
}

/** The whole arrangement of a recipe. Throws GeometryError only for structurally invalid input. */
export function buildArrangement(g: Geometry): Arrangement {
  validateGeometry(g);
  const inst = instantiate(g);
  const { domain } = inst;
  const planar = buildPlanar(domain, inst.pieces);
  const torus = glue(domain, planar);
  const classified = classify(g, domain, planar, torus, inst.resolved);
  const hash = varietyHash(torus, classified);
  const guides = inst.resolved.filter(r => r.guide).flatMap(r => r.curves);
  const rect = findRectPeriod(g.skeleton, g.repeat);
  const rectNotice = rect === null ? [NO_RECT_NOTICE]
    : periodTooLarge(rect.cells) ? [`texture period covers ${Math.round(rect.cells)} cells (> 64)`] : [];
  const arrangement: Arrangement = {
    period: { A: [domain.A[0], domain.A[1]], B: [domain.B[0], domain.B[1]], O: [domain.O[0], domain.O[1]] },
    domain: { O: [domain.O[0], domain.O[1]], A: [domain.A[0], domain.A[1]], B: [domain.B[0], domain.B[1]], tolMm: domain.tolMm, flatMm: domain.flatMm, minCellMm: domain.minCellMm },
    rect,
    planar, torus, classified, guides, hash,
    notices: [...new Set([...inst.notices, ...classified.notices, ...rectNotice])],
  };
  stripNegZero(arrangement);
  return arrangement;
}

/**
 * A copy of g with every `seq` explicit (spec §12.4): strokes without one get 0. Erasures without
 * one get their own seq each, in recipe order, from 1 + the largest seq in the recipe (strokes,
 * erasures and roles) up: after every stroke and every stamped edit, which is what a missing seq
 * means on them, and never sharing a seq, since erasures sharing one are one edit (instantiate.ts)
 * while unstamped ones apply one after another. Roles without one get the seq after all of those,
 * so they still see every erasure (face refs without one come after everything too: faceRefs.ts).
 * So the built arrangement never changes, and normalizing twice changes nothing. The new seqs can
 * pass Number.MAX_SAFE_INTEGER only for a recipe already stamped near it: validate the result.
 * g must have the shape of a Geometry (validateGeometry); it is not modified.
 */
export function normalizeSeq(g: Geometry): Geometry {
  const strokes = g.strokes.map(s => ({ ...s, seq: s.seq ?? 0 }));
  const stamped = [...strokes.map(s => s.seq), ...g.erasures.map(e => e.seq ?? 0), ...g.roles.map(r => r.at.seq ?? 0)];
  let next = 1 + stamped.reduce((m, s) => Math.max(m, s), 0);
  const erasures = g.erasures.map(e => ({ ...e, seq: e.seq ?? next++ }));
  return {
    ...g,
    strokes,
    erasures,
    roles: g.roles.map(r => ({ ...r, at: { ...r.at, seq: r.at.seq ?? next } })),
  };
}

/**
 * Which current torus face each face ref owns (spec §6.1, §12.5; conventions in faceRefs.ts): a
 * split face's children all inherit, a merge keeps the larger old face's ref. owner[f] is the index
 * of the ref owning torus face f, or −1; a ref that resolves to no face is a notice naming its index.
 * `arr` must be buildArrangement(g) (fresh, or cloned across the worker boundary). Malformed g or
 * refs throw GeometryError. Builds one old arrangement per distinct old recipe.
 */
export function resolveFaceRefs(g: Geometry, arr: Arrangement, refs: FaceRef[]): { owner: number[]; notices: string[] } {
  validateGeometry(g);
  validateFaceRefs(refs);
  return faceRefOwners(normalizeSeq(g), arr, refs, buildArrangement);
}

/**
 * Like resolveFaceRefs, but each ref on its own: faces[k] lists the current torus faces ref k owns
 * as if it were the only ref, so a later ref never drops an earlier one (paint marks stack: a later
 * mark overrides an earlier one only where they overlap, which the caller decides). Old
 * arrangements are built once per distinct old recipe across all refs.
 */
export function resolveEachFaceRef(g: Geometry, arr: Arrangement, refs: FaceRef[]): { faces: number[][]; notices: string[] } {
  validateGeometry(g);
  validateFaceRefs(refs);
  const n = normalizeSeq(g);
  const cache = new Map<string, Arrangement>();
  const build = (x: Geometry): Arrangement => {
    const key = JSON.stringify(x);
    let a = cache.get(key);
    if (!a) { a = buildArrangement(x); cache.set(key, a); }
    return a;
  };
  const notices: string[] = [];
  const faces = refs.map((ref, k) => {
    const r = faceRefOwners(n, arr, [ref], build);
    for (const s of r.notices) notices.push(s.replace(/^face ref 0/, `face ref ${k}`));
    const out: number[] = [];
    r.owner.forEach((o, f) => { if (o === 0) out.push(f); });
    return out;
  });
  return { faces, notices };
}

/**
 * The id of the torus face containing pMm (mm, any period copy), or −1 when pMm lies within about
 * tolMm of a real edge or vertex (see torus.ts). Works on an arrangement that crossed the worker
 * boundary (structuredClone or JSON) as well as on a fresh one.
 */
export function locateFace(arr: Arrangement, pMm: Vec2): number {
  return locateTorusFace(arr.domain, arr.planar, arr.torus, pMm);
}

/**
 * Intersection snaps visible in the window [corner, corner] (mm, inclusive within tolMm): every point where two
 * strokes meet (skeleton, user strokes and guides; a before b in stroke order; erasures ignored,
 * as x-snap resolution ignores them), then every point where a stroke meets its own period copies
 * (a === b), in every period copy inside the window, deduplicated within tolMm (a point that is
 * both keeps its two-stroke ref). Each ref has `near` = toLattice(p), so used as a stroke endpoint it resolves to p. The
 * window's corners must lie within ±MAX_LATTICE_COORD lattice units (else GeometryError
 * 'window-invalid'), the range recipes accept, so every returned ref is valid by construction.
 */
export function intersectionSnapCandidates(g: Geometry, windowMm: [Vec2, Vec2]): SnapPoint[] {
  validateGeometry(g);
  const w = windowMm as unknown;
  if (!Array.isArray(w) || w.length !== 2 || !w.every(c => Array.isArray(c) && c.length === 2 && c.every(x => typeof x === 'number' && Number.isFinite(x)))) {
    throw new GeometryError('window-invalid', 'window must be two finite [x, y] corners in mm');
  }
  // The window must lie within the lattice range validateGeometry accepts, so every returned ref is a
  // valid recipe snap by construction; that range also bounds the work (at most 128² cells of copies).
  const lo0: Vec2 = [Math.min(windowMm[0][0], windowMm[1][0]), Math.min(windowMm[0][1], windowMm[1][1])];
  const hi0: Vec2 = [Math.max(windowMm[0][0], windowMm[1][0]), Math.max(windowMm[0][1], windowMm[1][1])];
  const inRange = (q: Vec2): boolean => Math.abs(q[0]) <= MAX_LATTICE_COORD && Math.abs(q[1]) <= MAX_LATTICE_COORD;
  for (const c of [lo0, hi0, [lo0[0], hi0[1]], [hi0[0], lo0[1]]] as Vec2[]) {
    if (!inRange(toLattice(g.skeleton, c))) throw new GeometryError('window-invalid', `window corner [${c[0]}, ${c[1]}] mm lies beyond ±${MAX_LATTICE_COORD} lattice units`);
  }
  const { a, b } = latticeBasis(g.skeleton);
  const tolMm = TOL_REL * Math.min(Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1]));
  // Inclusive, with tolMm slack: a meet computed a rounding error outside the edge still counts.
  const lo: Vec2 = [lo0[0] - tolMm, lo0[1] - tolMm];
  const hi: Vec2 = [hi0[0] + tolMm, hi0[1] + tolMm];
  const { A, B } = periodVectors(g.skeleton, g.repeat);

  const pre: Geometry = { ...g, erasures: [] };
  const { resolved } = resolveStrokes(pre);
  const out: SnapPoint[] = [];
  const grid = new Map<string, Vec2[]>(); // dedupe buckets of side tolMm
  const key = (i: number, j: number): string => `${i},${j}`;
  const seen = (p: Vec2): boolean => {
    const i = Math.floor(p[0] / tolMm), j = Math.floor(p[1] / tolMm);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      for (const q of grid.get(key(i + di, j + dj)) ?? []) if (Math.hypot(p[0] - q[0], p[1] - q[1]) <= tolMm) return true;
    }
    const k = key(i, j);
    grid.set(k, [...(grid.get(k) ?? []), p]);
    return false;
  };
  for (const m of strokeMeets(pre, resolved)) {
    for (const p of m.pts) {
      for (const [i, j] of translatesNear([p, p], [lo, hi], { A, B })) {
        const q: Vec2 = [p[0] + i * A[0] + j * B[0] + 0, p[1] + i * A[1] + j * B[1] + 0];
        if (q[0] < lo[0] || q[0] > hi[0] || q[1] < lo[1] || q[1] > hi[1] || seen(q)) continue;
        const near = toLattice(g.skeleton, q);
        if (!inRange(near)) continue; // only the tolMm slack can reach past the range
        out.push({ ref: { k: 'x', a: m.a, b: m.b, near: [near[0] + 0, near[1] + 0] }, p: q });
      }
    }
  }
  // Stroke points come after every crossing, so a point that is both keeps its x-snap.
  for (const sp of strokePoints(pre, resolved)) {
    for (const [i, j] of translatesNear([sp.p, sp.p], [lo, hi], { A, B })) {
      const q: Vec2 = [sp.p[0] + i * A[0] + j * B[0] + 0, sp.p[1] + i * A[1] + j * B[1] + 0];
      if (q[0] < lo[0] || q[0] > hi[0] || q[1] < lo[1] || q[1] > hi[1] || seen(q)) continue;
      const near = toLattice(g.skeleton, q);
      if (!inRange(near)) continue;
      out.push({ ref: { k: 'p', s: sp.s, f: sp.f, near: [near[0] + 0, near[1] + 0] }, p: q });
    }
  }
  return out;
}
