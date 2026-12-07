// Which period copies of F a view box needs. Pure ES2022.

import type { Curve, Vec2 } from '../kernel/index';
import { bbox } from '../kernel/curves';

export const COPY_CAP = 4096;

type P = { A: Vec2; B: Vec2; O: Vec2 };

/**
 * Every (i, j) whose copy O + iA + jB + F overlaps the box [lo, hi] (mm), a copy that only touches it
 * not counting. More than `cap` of them: the nearest to the box centre win (ring by ring from the
 * copy under it). Order: nearest ring first.
 */
export function periodCopies(period: P, lo: Vec2, hi: Vec2, cap: number = COPY_CAP): [number, number][] {
  const { A, B, O } = period;
  const det = A[0] * B[1] - A[1] * B[0];
  if (!(Math.abs(det) > 0) || cap <= 0) return [];
  const eps = 1e-9 * Math.max(Math.hypot(A[0], A[1]), Math.hypot(B[0], B[1]));
  // Lattice coordinates (u, v) of a mm point relative to O.
  const lat = (x: number, y: number): [number, number] => {
    const dx = x - O[0], dy = y - O[1];
    return [(dx * B[1] - dy * B[0]) / det, (A[0] * dy - A[1] * dx) / det];
  };
  const cs = [lat(lo[0], lo[1]), lat(hi[0], lo[1]), lat(lo[0], hi[1]), lat(hi[0], hi[1])];
  const uMin = Math.min(...cs.map(c => c[0])), uMax = Math.max(...cs.map(c => c[0]));
  const vMin = Math.min(...cs.map(c => c[1])), vMax = Math.max(...cs.map(c => c[1]));
  const i0 = Math.floor(uMin) - 1, i1 = Math.ceil(uMax) + 1;
  const j0 = Math.floor(vMin) - 1, j1 = Math.ceil(vMax) + 1;

  // Separating-axis test of the parallelogram against the box: axes x, y, and the normals of A and B.
  const corner = (i: number, j: number): Vec2[] => {
    const x = O[0] + i * A[0] + j * B[0], y = O[1] + i * A[1] + j * B[1];
    return [[x, y], [x + A[0], y + A[1]], [x + B[0], y + B[1]], [x + A[0] + B[0], y + A[1] + B[1]]];
  };
  const boxCorners: Vec2[] = [[lo[0], lo[1]], [hi[0], lo[1]], [lo[0], hi[1]], [hi[0], hi[1]]];
  const axes: Vec2[] = [[1, 0], [0, 1], [-A[1], A[0]], [-B[1], B[0]]];
  const meets = (i: number, j: number): boolean => {
    const pc = corner(i, j);
    for (const ax of axes) {
      const n = Math.hypot(ax[0], ax[1]);
      const proj = (p: Vec2): number => (p[0] * ax[0] + p[1] * ax[1]) / n;
      const a = pc.map(proj), b = boxCorners.map(proj);
      if (Math.min(...a) >= Math.max(...b) - eps || Math.max(...a) <= Math.min(...b) + eps) return false;
    }
    return true;
  };

  const cu = Math.min(i1, Math.max(i0, Math.floor((uMin + uMax) / 2)));
  const cv = Math.min(j1, Math.max(j0, Math.floor((vMin + vMax) / 2)));
  const out: [number, number][] = [];
  const rMax = Math.max(cu - i0, i1 - cu, cv - j0, j1 - cv);
  const test = (i: number, j: number): void => {
    if (i < i0 || i > i1 || j < j0 || j > j1) return;
    if (meets(i, j)) out.push([i, j]);
  };
  for (let r = 0; r <= rMax && out.length < cap; r++) {
    if (r === 0) { test(cu, cv); continue; }
    for (let k = -r; k <= r; k++) { test(cu + k, cv - r); test(cu + k, cv + r); }
    for (let k = -r + 1; k <= r - 1; k++) { test(cu - r, cv + k); test(cu + r, cv + k); }
  }
  return out.length > cap ? out.slice(0, cap) : out;
}

/**
 * How far (mm) the curves reach beyond the bounding box of F, on any side; 0 when they stay inside.
 * Curves not clipped to F (guides) show from a copy whose F is off-screen: pad the view box by this.
 */
export function curveOverflow(curves: Curve[], period: P): number {
  const { A, B, O } = period;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]], ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  const fx0 = Math.min(...xs), fx1 = Math.max(...xs), fy0 = Math.min(...ys), fy1 = Math.max(...ys);
  let m = 0;
  for (const c of curves) {
    const [lo, hi] = bbox(c);
    m = Math.max(m, fx0 - lo[0], fy0 - lo[1], hi[0] - fx1, hi[1] - fy1);
  }
  return m;
}
