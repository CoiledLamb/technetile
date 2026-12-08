// A preset's picture: the pattern's edges over a window of a few cells, as a self-contained SVG
// string. Pure ES2022: the DOM only ever sees the string.

import type { Arrangement, Curve, Skeleton, Vec2 } from '../kernel/index';
import { periodCopies } from './copies';
import { sceneOf } from './scene';

export interface ThumbnailOpts {
  sizePx?: number;    // rendered width and height, CSS px (default 48)
  spanPeriods?: number; // window side, in the period's longer side max(|A|, |B|) (default 2)
}

const TAU = 2 * Math.PI;
const STROKE_PX = 1.25;

const num = (n: number): string => String(Math.round(n * 1000) / 1000);

/** One curve as SVG path data, translated by (dx, dy) mm; y is flipped (kernel up, SVG down). */
export function curveD(c: Curve, dx: number, dy: number): string {
  if (c.kind === 'seg') return `M${num(c.a[0] + dx)} ${num(-(c.a[1] + dy))}L${num(c.b[0] + dx)} ${num(-(c.b[1] + dy))}`;
  const at = (t: number): string => `${num(c.c[0] + dx + c.r * Math.cos(t))} ${num(-(c.c[1] + dy + c.r * Math.sin(t)))}`;
  const r = num(c.r);
  // Kernel arcs run CCW; with y flipped that is the negative-angle direction on screen (sweep 0).
  if (c.t1 - c.t0 >= TAU * (1 - 1e-12)) {
    const mid = c.t0 + Math.PI;
    return `M${at(c.t0)}A${r} ${r} 0 1 0 ${at(mid)}A${r} ${r} 0 1 0 ${at(c.t0)}`;
  }
  return `M${at(c.t0)}A${r} ${r} 0 ${c.t1 - c.t0 > Math.PI ? 1 : 0} 0 ${at(c.t1)}`;
}

const FIX_TOL = 1e-5; // x the period's longer side: a symmetry fixes a point up to a lattice vector within this

/** The period lattice coordinates (in A, B) of a mm vector. */
function inPeriod(arr: Arrangement, v: Vec2): [number, number] {
  const { A, B } = arr.period;
  const det = A[0] * B[1] - A[1] * B[0];
  return [(v[0] * B[1] - v[1] * B[0]) / det, (A[0] * v[1] - A[1] * v[0]) / det];
}

/** How many of the arrangement's symmetries fix p, each up to a lattice vector of the period (the identity counts). */
export function stabiliserOrder(arr: Arrangement, p: Vec2): number {
  const { A, B } = arr.period;
  const tol = FIX_TOL * Math.max(Math.hypot(A[0], A[1]), Math.hypot(B[0], B[1]));
  const lenA = Math.hypot(A[0], A[1]), lenB = Math.hypot(B[0], B[1]);
  let n = 0;
  for (const { linear: L, t } of arr.classified.symmetries) {
    const w = inPeriod(arr, [L[0] * p[0] + L[1] * p[1] + t[0] - p[0], L[2] * p[0] + L[3] * p[1] + t[1] - p[1]]);
    if (Math.abs(w[0] - Math.round(w[0])) * lenA <= tol && Math.abs(w[1] - Math.round(w[1])) * lenB <= tol) n++;
  }
  return n;
}

/**
 * The motif the thumbnail is centred on: among every torus face's centroid and every real vertex,
 * the point with the largest stabiliser order; ties go to a face centroid, then to the one nearest
 * the period's middle (A + B) / 2. Placed in the lattice copy nearest that middle. A pattern with
 * no face or vertex candidate falls back to the middle.
 */
export function thumbnailCentre(arr: Arrangement): Vec2 {
  const { A, B } = arr.period;
  const mid: Vec2 = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  const near = (p: Vec2): Vec2 => { // the lattice copy of p nearest mid
    const w = inPeriod(arr, [p[0] - mid[0], p[1] - mid[1]]);
    const i = Math.round(w[0]), j = Math.round(w[1]);
    return [p[0] - i * A[0] - j * B[0], p[1] - i * A[1] - j * B[1]];
  };
  const cands = [
    ...arr.torus.faces.map(f => ({ p: near(f.centroid), face: true })),
    ...arr.torus.realVertices.map(v => ({ p: near(v), face: false })),
  ].map(c => ({ ...c, order: stabiliserOrder(arr, c.p), d: Math.hypot(c.p[0] - mid[0], c.p[1] - mid[1]) }));
  cands.sort((x, y) => y.order - x.order || Number(y.face) - Number(x.face) || x.d - y.d);
  return cands.length > 0 ? cands[0].p : mid;
}

/**
 * The pattern in a square window of `spanPeriods` periods (the repeating tile, not a lattice cell),
 * centred on its most symmetric motif (thumbnailCentre). `skeleton` is unused now that the frame
 * comes from the arrangement; it stays for the call sites.
 */
export function thumbnailSvg(arr: Arrangement, _skeleton: Skeleton, opts: ThumbnailOpts = {}): string {
  const sizePx = opts.sizePx ?? 48;
  const spanPeriods = opts.spanPeriods ?? 2;
  const { A, B } = arr.period;
  const side = spanPeriods * Math.max(Math.hypot(A[0], A[1]), Math.hypot(B[0], B[1]));
  const [cx, cy] = thumbnailCentre(arr);
  const lo: [number, number] = [cx - side / 2, cy - side / 2];
  const hi: [number, number] = [cx + side / 2, cy + side / 2];

  const curves = sceneOf(arr).edges.flatMap(e => e.curves);
  let d = '';
  for (const [i, j] of periodCopies(arr.period, lo, hi)) {
    const dx = i * A[0] + j * B[0], dy = i * A[1] + j * B[1];
    for (const c of curves) d += curveD(c, dx, dy);
  }
  const viewBox = `${lo[0]} ${-hi[1]} ${side} ${side}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="${viewBox}" overflow="hidden">`
    + `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${STROKE_PX}" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
