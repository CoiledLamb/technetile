// A preset's picture: the pattern's edges over a window of a few cells, as a self-contained SVG
// string. Pure ES2022: the DOM only ever sees the string.

import type { Arrangement, Curve, Skeleton } from '../kernel/index';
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

/**
 * The pattern in a square window of `spanPeriods` periods (the repeating tile, not a lattice cell),
 * centred on the middle of the period's parallelogram at the lattice origin: the repeat unit the user
 * reads (sceneOf's outline), not F, which the kernel offsets off the nodes. `skeleton` is unused now
 * that the frame comes from the period; it stays for the call sites.
 */
export function thumbnailSvg(arr: Arrangement, _skeleton: Skeleton, opts: ThumbnailOpts = {}): string {
  const sizePx = opts.sizePx ?? 48;
  const spanPeriods = opts.spanPeriods ?? 2;
  const { A, B } = arr.period;
  const side = spanPeriods * Math.max(Math.hypot(A[0], A[1]), Math.hypot(B[0], B[1]));
  const cx = (A[0] + B[0]) / 2, cy = (A[1] + B[1]) / 2;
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
