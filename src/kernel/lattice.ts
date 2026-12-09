import { GeometryError } from './errors';
import { rat, ratValue } from './rational';
import type { Rat, Skeleton, Vec2 } from './types';

const SQRT3 = Math.sqrt(3);
const MAX_PERIOD_CELLS = 64;
/** Repeat unit: 1..MAX_REPEAT lattice cells each way. */
export const MAX_REPEAT = 6;
const SEARCH = 16;
// Allowed rotated-square aspects w:h (inverses are checked too).
const ROTATED_ASPECTS: Rat[] = [[1, 1], [2, 1], [3, 2], [4, 3], [3, 1]];

const isRat = (r: unknown): r is Rat =>
  Array.isArray(r) && r.length === 2 && Number.isSafeInteger(r[0]) && Number.isSafeInteger(r[1]) && r[1] > 0;

function sameRat(r: Rat, n: number, d: number): boolean {
  const q = rat(r[0], r[1]);
  return q[0] === n && q[1] === d;
}

const LATTICES: readonly string[] = ['square', 'triangle', 'hexagon'];
const MIN_CELL_MM = 1;
const MAX_CELL_MM = 100_000;
/** A possibly malformed value for an error message (a number pair as n/d, or n<sep>d); never throws. */
export function show(x: unknown, sep = '/'): string {
  if (Array.isArray(x) && x.length === 2 && x.every(v => typeof v === 'number')) return `${x[0]}${sep}${x[1]}`;
  try { return JSON.stringify(x) ?? String(x); } catch { return Object.prototype.toString.call(x); }
}

/**
 * Throws GeometryError unless s and repeat describe a valid skeleton. Robust to arbitrary input
 * (recipes come from URLs): wrong types throw the matching code, never a TypeError.
 */
export function validateSkeleton(s: Skeleton, repeat: [number, number]): void {
  if (s === null || typeof s !== 'object' || Array.isArray(s)) throw new GeometryError('recipe-invalid', 'skeleton must be an object');
  if (!LATTICES.includes(s.lattice)) throw new GeometryError('recipe-invalid', `unknown lattice ${show(s.lattice)}`);
  if (!Array.isArray(repeat) || repeat.length !== 2) throw new GeometryError('repeat-range', `repeat ${show(repeat)} must be [N, M]`);
  for (const n of repeat) {
    if (!Number.isInteger(n) || n < 1 || n > MAX_REPEAT) throw new GeometryError('repeat-range', `repeat ${show(repeat, 'x')} outside 1..${MAX_REPEAT}`);
  }
  if (!Array.isArray(s.cellMm) || s.cellMm.length !== 2) throw new GeometryError('size-invalid', `cellMm ${show(s.cellMm)} must be [w, h]`);
  const [w, h] = s.cellMm;
  if (typeof w !== 'number' || typeof h !== 'number' || !(w >= MIN_CELL_MM && w <= MAX_CELL_MM && h >= MIN_CELL_MM && h <= MAX_CELL_MM)) {
    throw new GeometryError('size-invalid', `cell ${show(s.cellMm, 'x')} must be finite, in ${MIN_CELL_MM}..${MAX_CELL_MM} mm`);
  }
  const square = s.lattice === 'square';
  if (!square && w !== h) throw new GeometryError('size-invalid', `${s.lattice} edges must be equal, got ${w}x${h}`);

  const rotOk = square ? s.rotationDeg === 0 || s.rotationDeg === 45 : s.rotationDeg === 0 || s.rotationDeg === 30;
  if (!rotOk) throw new GeometryError('rotation-invalid', `${show(s.rotationDeg)}° on ${s.lattice}`);

  if (square && s.rotationDeg === 45) {
    const ok = ROTATED_ASPECTS.some(([n, d]) => {
      const t = n / d;
      return Math.abs(w / h - t) <= 1e-9 * t || Math.abs(h / w - t) <= 1e-9 * t;
    });
    if (!ok) throw new GeometryError('aspect-not-rational', `${w}x${h} at 45°`);
  }

  const dropOk = isRat(s.drop) && (sameRat(s.drop, 0, 1) || (square && (sameRat(s.drop, 1, 2) || sameRat(s.drop, 1, 3) || sameRat(s.drop, 1, 4))));
  if (!dropOk) throw new GeometryError('drop-invalid', `drop ${show(s.drop)} on ${s.lattice}`);

  if (s.intervals !== undefined) {
    if (s.intervals === null || typeof s.intervals !== 'object' || Array.isArray(s.intervals)) throw new GeometryError('intervals-invalid', `intervals ${show(s.intervals)} must be an object`);
    if (!square) throw new GeometryError('intervals-invalid', `intervals only apply to square lattices`);
    for (const r of [s.intervals.x, s.intervals.y]) {
      if (r !== undefined && !(isRat(r) && r[0] > 0 && r[0] < r[1])) {
        throw new GeometryError('intervals-invalid', `${show(r)} not in (0,1)`);
      }
    }
  }
}

function rotate(v: Vec2, deg: number): Vec2 {
  if (deg === 0) return v;
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const sn = Math.sin(t);
  return [v[0] * c - v[1] * sn, v[0] * sn + v[1] * c];
}

export function latticeBasis(s: Skeleton): { a: Vec2; b: Vec2 } {
  const [w, h] = s.cellMm;
  let a: Vec2;
  let b: Vec2;
  if (s.lattice === 'square') {
    a = [w, 0];
    b = [ratValue(s.drop) * w, h];
  } else if (s.lattice === 'triangle') {
    a = [w, 0];
    b = [w / 2, (w * SQRT3) / 2];
  } else {
    a = [SQRT3 * w, 0];
    b = [(SQRT3 * w) / 2, (3 * w) / 2];
  }
  return { a: rotate(a, s.rotationDeg), b: rotate(b, s.rotationDeg) };
}

export function periodVectors(s: Skeleton, repeat: [number, number]): { A: Vec2; B: Vec2 } {
  const { a, b } = latticeBasis(s);
  return { A: [repeat[0] * a[0], repeat[0] * a[1]], B: [repeat[1] * b[0], repeat[1] * b[1]] };
}

/** Exact lattice point (cell i,j plus fractions u,v of the basis) to mm. */
export function lift(s: Skeleton, i: number, j: number, u: Rat, v: Rat): Vec2 {
  return fromLattice(s, [i + ratValue(u), j + ratValue(v)]);
}

export function fromLattice(s: Skeleton, p: Vec2): Vec2 {
  const { a, b } = latticeBasis(s);
  return [p[0] * a[0] + p[1] * b[0], p[0] * a[1] + p[1] * b[1]];
}

export function toLattice(s: Skeleton, p: Vec2): Vec2 {
  const { a, b } = latticeBasis(s);
  const det = a[0] * b[1] - a[1] * b[0];
  return [(p[0] * b[1] - p[1] * b[0]) / det, (a[0] * p[1] - a[1] * p[0]) / det];
}

/**
 * Smallest axis-aligned rectangle that tiles the period lattice (the rectangular texture period),
 * with its size in lattice cells; null when no such rectangle exists within the search range
 * (±SEARCH periods per axis). Never throws: a large period is the caller's warning to give
 * (spec §5.1: past 8 × 8 cells, warn and offer the nearest rational aspect).
 */
export function findRectPeriod(s: Skeleton, repeat: [number, number]): { wMm: number; hMm: number; cells: number } | null {
  const { A, B } = periodVectors(s, repeat);
  const tol = 1e-6 * Math.hypot(A[0], A[1]);
  let wMm = Infinity;
  let hMm = Infinity;
  for (let m = -SEARCH; m <= SEARCH; m++) {
    for (let n = -SEARCH; n <= SEARCH; n++) {
      const x = m * A[0] + n * B[0];
      const y = m * A[1] + n * B[1];
      if (Math.abs(y) < tol && x > 0 && x < wMm) wMm = x;
      if (Math.abs(x) < tol && y > 0 && y < hMm) hMm = y;
    }
  }
  if (!Number.isFinite(wMm) || !Number.isFinite(hMm)) return null;
  const { a, b } = latticeBasis(s);
  return { wMm, hMm, cells: (wMm * hMm) / Math.abs(a[0] * b[1] - a[1] * b[0]) };
}

/** True when a texture period of `cells` lattice cells exceeds the 8 × 8 budget (spec §5.1). */
export const periodTooLarge = (cells: number): boolean => cells > MAX_PERIOD_CELLS + 1e-9;

/** findRectPeriod, throwing GeometryError 'period-too-large' when there is none or it exceeds 64 cells. */
export function rectPeriod(s: Skeleton, repeat: [number, number]): { wMm: number; hMm: number } {
  const r = findRectPeriod(s, repeat);
  if (r === null) throw new GeometryError('period-too-large', 'no rectangular period within search range');
  if (periodTooLarge(r.cells)) throw new GeometryError('period-too-large', `${Math.round(r.cells)} cells exceeds ${MAX_PERIOD_CELLS}`);
  return { wMm: r.wMm, hMm: r.hMm };
}
