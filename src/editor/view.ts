// The 2D view: which mm point sits at the canvas centre and how many CSS px one mm takes.
// Screen y grows down, mm y grows up. Pure ES2022; the DOM lives in src/ui/canvas.ts.

import type { Vec2 } from '../kernel/index';

export interface View { cx: number; cy: number; pxPerMm: number; w: number; h: number } // w, h in CSS px
export interface PeriodLike { A: Vec2; B: Vec2; O: Vec2 }

export const MIN_PX_PER_MM = 0.02;
export const MAX_PX_PER_MM = 20;
const FIT_PERIODS = 2.3;

const clampScale = (s: number): number => Math.min(MAX_PX_PER_MM, Math.max(MIN_PX_PER_MM, s));

export function toMm(v: View, sx: number, sy: number): Vec2 {
  return [v.cx + (sx - v.w / 2) / v.pxPerMm, v.cy - (sy - v.h / 2) / v.pxPerMm];
}

export function toPx(v: View, p: Vec2): Vec2 {
  return [v.w / 2 + (p[0] - v.cx) * v.pxPerMm, v.h / 2 - (p[1] - v.cy) * v.pxPerMm];
}

/** Scales by `factor` about the screen point (sx, sy), which keeps its mm point; pxPerMm stays in [0.02, 20]. */
export function zoomAt(v: View, sx: number, sy: number, factor: number): View {
  const m = toMm(v, sx, sy);
  const s = clampScale(v.pxPerMm * factor);
  return { ...v, pxPerMm: s, cx: m[0] - (sx - v.w / 2) / s, cy: m[1] + (sy - v.h / 2) / s };
}

/**
 * Centres the repeat outline (one period at the lattice origin, as the scene draws it; F's offset O
 * is the kernel's, not the user's) and scales so its longer side takes 1/2.3 of the shorter screen side.
 */
export function fit(v: View, period: PeriodLike): View {
  const { A, B } = period;
  const side = Math.max(Math.hypot(A[0], A[1]), Math.hypot(B[0], B[1]), 1e-9);
  const s = clampScale(Math.min(v.w, v.h) / (FIT_PERIODS * side));
  return { ...v, pxPerMm: s, cx: (A[0] + B[0]) / 2, cy: (A[1] + B[1]) / 2 };
}
