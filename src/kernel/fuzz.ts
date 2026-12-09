// Gesture fuzzer (spec §7.5): random recipes that imitate a user's drawing, for the robustness test
// and the variety gate. Deterministic given the rng.
//
// Rules (plan Task 10):
// - Repeat N, M ∈ {1, 2}; snap density ∈ {2, 3, 4}.
// - 1–3 gestures, each uniformly one of seg / line / arc / erase; 0–2 free guide strokes first
//   (seg / line / arc with guide: true), which do not count as gestures.
//   Half the lines run through any snap (as a seg end) along a small lattice direction.
// - Every grid endpoint is a random `gridSnapCandidates` point of a random cell in the repeat unit
//   or its ±1 neighbours (each endpoint draws its own cell). A segment endpoint is instead, with
//   probability 0.3, an x-snap: a random intersection of the strokes drawn so far, from
//   `intersectionSnapCandidates` over the repeat unit's bounding box (grid snap if there is none).
// - An arc is a full circle with probability 0.5, else it has both `from` and `to` (grid points).
// - An erase picks a random existing non-guide stroke (skeleton included) that still has geometry,
//   samples one of its resolved curves with `pointAt` at a generic parameter (uniform in the middle
//   90%, so never at a cut point or an end), and converts it with `toLattice`, reduced into the
//   repeat unit modulo the period (erasures act on every period copy; this keeps `near` within the
//   recipe range for periodic lines whose one-period curve runs far out).
// Every recipe passes validateGeometry: all snaps and `near`s stay within a few lattice units and
// every grid fraction is a small exact one from gridSnapCandidates (denominators ≤ 12).

import { pointAt } from './curves';
import { intersectionSnapCandidates } from './index';
import { linePeriod, resolveStrokes } from './instantiate';
import { fromLattice, toLattice } from './lattice';
import { gridSnapCandidates } from './snaps';
import type { Geometry, Skeleton, SnapRef, Stroke, Vec2 } from './types';
import { MAX_LINE_CROSSINGS } from './validate';

/** Mulberry32: a small, fast, seedable PRNG with values in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The six skeleton presets of spec §7.5. */
export const FUZZ_PRESETS: Skeleton[] = [
  { lattice: 'square', cellMm: [300, 300], rotationDeg: 0, drop: [0, 1] },
  { lattice: 'square', cellMm: [300, 300], rotationDeg: 45, drop: [0, 1] },
  { lattice: 'square', cellMm: [600, 300], rotationDeg: 0, drop: [1, 2] },
  { lattice: 'triangle', cellMm: [200, 200], rotationDeg: 0, drop: [0, 1] },
  { lattice: 'hexagon', cellMm: [100, 100], rotationDeg: 0, drop: [0, 1] },
  { lattice: 'square', cellMm: [450, 450], rotationDeg: 0, drop: [0, 1], intervals: { x: [2, 3] } },
];

const X_SNAP_P = 0.3;
const FULL_CIRCLE_P = 0.5;
const ERASE_LO = 0.05; // erase samples t uniformly in [ERASE_LO, 1 − ERASE_LO] of the curve's range

type Rng = () => number;
const int = (rng: Rng, n: number): number => Math.floor(rng() * n); // uniform in 0..n−1
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[int(rng, xs.length)];
const DENSITIES = [2, 3, 4] as const;
const STROKE_KINDS = ['seg', 'line', 'arc'] as const;
const DIR_LINE_P = 0.5; // a line gesture through any snap along a lattice direction, else through two grid points
const LINE_DIRS: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2], [2, -1], [1, -2]];
const GESTURES = ['seg', 'line', 'arc', 'erase'] as const;

/** A random recipe on `preset`: 0–2 guides, then 1–3 gestures (see the header for the rules). */
export function randomGeometry(rng: Rng, preset: Skeleton): Geometry {
  const N = 1 + int(rng, 2), M = 1 + int(rng, 2);
  const density = pick(rng, DENSITIES);
  const skeleton: Skeleton = JSON.parse(JSON.stringify(preset)) as Skeleton;
  const g: Geometry = { skeleton, repeat: [N, M], strokes: [], erasures: [], roles: [] };

  const gridPoint = (): SnapRef => {
    const cell: [number, number] = [-1 + int(rng, N + 2), -1 + int(rng, M + 2)];
    return pick(rng, gridSnapCandidates(skeleton, density, cell, { interior: false }));
  };
  // The repeat unit's bounding box in mm: the window for x-snap candidates.
  const corners = ([[0, 0], [N, 0], [0, M], [N, M]] as Vec2[]).map(c => fromLattice(skeleton, c));
  const window: [Vec2, Vec2] = [
    [Math.min(...corners.map(c => c[0])), Math.min(...corners.map(c => c[1]))],
    [Math.max(...corners.map(c => c[0])), Math.max(...corners.map(c => c[1]))],
  ];
  const segPoint = (): SnapRef => {
    if (rng() < X_SNAP_P) {
      const xs = intersectionSnapCandidates(g, window);
      if (xs.length > 0) return pick(rng, xs).ref;
    }
    return gridPoint();
  };
  const draw = (kind: (typeof STROKE_KINDS)[number], id: string, guide: boolean): Stroke => {
    const extra = guide ? { guide: true } : {};
    if (kind === 'seg') { const p = segPoint(); return { id, kind, p, q: segPoint(), ...extra }; }
    if (kind === 'line' && rng() < DIR_LINE_P) { // through any snap, along a small lattice direction
      return { id, kind, p: segPoint(), dir: pick(rng, LINE_DIRS), ...extra };
    }
    if (kind === 'line') {
      // As the editor does: a line too fine for the kernel is not drawn (redraw its far end).
      const p = gridPoint();
      for (let k = 0; k < 20; k++) {
        const q = gridPoint();
        const lp = p.k === 'g' && q.k === 'g' ? linePeriod(p, q, [N, M]) : null;
        if (lp && lp.crossings <= MAX_LINE_CROSSINGS) return { id, kind, p, q, ...extra };
      }
      return { id, kind: 'seg', p, q: gridPoint(), ...extra };
    }
    const c = gridPoint(), r = gridPoint();
    if (rng() < FULL_CIRCLE_P) return { id, kind, c, r, ...extra };
    const from = gridPoint();
    return { id, kind, c, r, from, to: gridPoint(), ...extra };
  };
  const erase = (): void => {
    const live = resolveStrokes(g).resolved.filter(r => !r.guide && r.curves.length > 0);
    if (live.length === 0) return;
    const r = pick(rng, live);
    const c = pick(rng, r.curves);
    const f = ERASE_LO + (1 - 2 * ERASE_LO) * rng();
    const t = c.kind === 'seg' ? f : c.t0 + f * (c.t1 - c.t0);
    const [x, y] = toLattice(skeleton, pointAt(c, t));
    g.erasures.push({ stroke: r.stroke, near: [x - N * Math.floor(x / N), y - M * Math.floor(y / M)] });
  };

  const guides = int(rng, 3);
  for (let k = 0; k < guides; k++) g.strokes.push(draw(pick(rng, STROKE_KINDS), `g${k}`, true));
  const gestures = 1 + int(rng, 3);
  for (let k = 0; k < gestures; k++) {
    const kind = pick(rng, GESTURES);
    if (kind === 'erase') erase();
    else g.strokes.push(draw(kind, `s${k}`, false));
  }
  return g;
}
