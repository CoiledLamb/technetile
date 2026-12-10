// The drawing tools' state machine: clicks on snaps become strokes. Pure ES2022, no DOM; the
// pointer and keyboard code lives in src/ui/input.ts.

import { fromLattice, type Curve, type Stroke, type Vec2 } from '../../kernel/index';
import { dirPeriod, linePeriod } from '../../kernel/instantiate';
import { MAX_LINE_CROSSINGS } from '../../kernel/validate';
import { nextSeq, type Recipe } from '../recipe';
import { normalizeStroke, type Snap } from '../snaps';
import type { SymMode } from '../status';

export type Tool = 'segment' | 'line' | 'circle' | 'arc' | 'erase' | 'select' | 'paint';
export interface DrawState {
  tool: Tool;
  guide: boolean;
  pending: Snap[];          // clicked so far: segment/line [p], circle [c], arc [c] or [c, start]
  sweep: number;            // arc after the start: the signed angle swept around the centre, rad (CCW positive)
  lastAngle: number | null; // arc after the start: the cursor's last angle around the centre
  sym: SymMode;             // per-stroke symmetry for new strokes (M); a tool state, not saved
}

const TAU = 2 * Math.PI;
const SAME_MM = 1e-3;   // two snaps closer than this are the same point
const SAME_RAD = 1e-6;  // an arc end this close to the start angle is degenerate
const MAX_DIR = 12;     // a direction line's lattice direction: steps up to this many cells each way
const ON_LINE_MM = 1e-4; // a second click this close to a lattice direction from the first lies on it

const gcd = (a: number, b: number): number => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
/** Primitive lattice directions, one sign each, simplest first. */
const DIRS: [number, number][] = [];
for (let m = 1; m <= MAX_DIR; m++) for (let du = -m; du <= m; du++) for (let dv = -m; dv <= m; dv++) {
  if (Math.max(Math.abs(du), Math.abs(dv)) !== m || gcd(du, dv) !== 1 || du < 0 || (du === 0 && dv < 0)) continue;
  DIRS.push([du, dv]);
}

/**
 * The periodic line a second click at `at` makes from `first`, or null when it can't repeat. Two
 * grid snaps make a line through both, as before; otherwise the line runs through `first` (any
 * snap) and must head along a lattice direction to reach `at`, which only sets that direction.
 */
export function lineThrough(r: Recipe, first: Snap, at: Snap): Stroke | null {
  if (dist(first.p, at.p) < SAME_MM) return null;
  const repeat = r.geometry.repeat;
  if (first.ref.k === 'g' && at.ref.k === 'g') {
    const lp = linePeriod(first.ref, at.ref, repeat); // the kernel refuses a line this fine
    return lp !== null && lp.crossings > MAX_LINE_CROSSINGS ? null : { id: '', kind: 'line', p: first.ref, q: at.ref };
  }
  const sk = r.geometry.skeleton, o = fromLattice(sk, [0, 0]);
  const w: Vec2 = [at.p[0] - first.p[0], at.p[1] - first.p[1]];
  for (const dir of DIRS) {
    const e = fromLattice(sk, dir), v: Vec2 = [e[0] - o[0], e[1] - o[1]];
    if (Math.abs(v[0] * w[1] - v[1] * w[0]) / Math.hypot(v[0], v[1]) > ON_LINE_MM) continue;
    return dirPeriod(dir, repeat).crossings > MAX_LINE_CROSSINGS ? null : { id: '', kind: 'line', p: first.ref, dir };
  }
  return null;
}

export function initDraw(tool: Tool = 'segment'): DrawState {
  return { tool, guide: false, pending: [], sweep: 0, lastAngle: null, sym: 'none' };
}
/** Switching tool cancels whatever is pending; the guide flag and the symmetry mode stay. */
export function setTool(s: DrawState, tool: Tool): DrawState { return { ...initDraw(tool), guide: s.guide, sym: s.sym }; }
export function toggleGuide(s: DrawState): DrawState { return { ...s, guide: !s.guide }; }
const NEXT_SYM: Record<SymMode, SymMode> = { none: 'mirror', mirror: 'rotate', rotate: 'full', full: 'none' };
/** M: none → mirror → rotate → full → none. */
export function cycleSym(s: DrawState): DrawState { return { ...s, sym: NEXT_SYM[s.sym] }; }
export function cancel(s: DrawState): DrawState { return { ...s, pending: [], sweep: 0, lastAngle: null }; }
/** The tools that draw: the others take no clicks and show no snap markers. */
export const isDrawingTool = (t: Tool): boolean => t === 'segment' || t === 'line' || t === 'circle' || t === 'arc';

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angleAt = (c: Vec2, p: Vec2): number => Math.atan2(p[1] - c[1], p[0] - c[0]);
const wrap = (a: number): number => { const m = ((a + Math.PI) % TAU + TAU) % TAU - Math.PI; return m === -Math.PI ? Math.PI : m; };

/** Arc after the start: the cursor's angle step, wrapped to (−π, π], adds to the signed sweep. */
export function drawMove(s: DrawState, cursor: Vec2): DrawState {
  if (s.tool !== 'arc' || s.pending.length !== 2) return s;
  const c = s.pending[0].p;
  if (dist(cursor, c) < SAME_MM) return s;
  const a = angleAt(c, cursor);
  if (s.lastAngle === null) return { ...s, lastAngle: a };
  return { ...s, sweep: s.sweep + wrap(a - s.lastAngle), lastAngle: a };
}

export function drawClick(s: DrawState, at: Snap, r: Recipe): { state: DrawState; stroke?: Stroke } {
  const base = { guide: s.guide ? true : undefined };
  const finish = (stroke: Stroke, state: DrawState): { state: DrawState; stroke: Stroke } => {
    const seq = nextSeq(r);
    const ids = new Set(r.geometry.strokes.map(x => x.id));
    let id = `u${seq}`; // an unstamped stroke may already hold it (a hand-made recipe)
    for (let n = 2; ids.has(id); n++) id = `u${seq}.${n}`;
    const made = { ...stroke, id, seq, ...(base.guide ? { guide: true } : {}) } as Stroke;
    return { state, stroke: normalizeStroke(r, made) };
  };
  const [first] = s.pending;
  switch (s.tool) {
    case 'segment': {
      if (!first) return { state: { ...s, pending: [at] } };
      if (dist(first.p, at.p) < SAME_MM) return { state: s };
      return finish({ id: '', kind: 'seg', p: first.ref, q: at.ref }, { ...s, pending: [at] });
    }
    case 'line': {
      if (!first) return { state: { ...s, pending: [at] } };
      const made = lineThrough(r, first, at);
      return made ? finish(made, cancel(s)) : { state: s };
    }
    case 'circle': {
      if (!first) return { state: { ...s, pending: [at] } };
      if (dist(first.p, at.p) < SAME_MM) return { state: s };
      return finish({ id: '', kind: 'arc', c: first.ref, r: at.ref }, cancel(s));
    }
    case 'arc': {
      if (!first) return { state: { ...s, pending: [at] } };
      if (s.pending.length === 1) {
        if (dist(first.p, at.p) < SAME_MM) return { state: s };
        return { state: { ...s, pending: [first, at], sweep: 0, lastAngle: angleAt(first.p, at.p) } };
      }
      const start = s.pending[1];
      if (dist(first.p, at.p) < SAME_MM) return { state: s };
      const moved = drawMove(s, at.p); // the click's own position counts toward the sweep
      if (Math.abs(wrap(angleAt(first.p, at.p) - angleAt(first.p, start.p))) < SAME_RAD) return { state: s };
      // The kernel arc runs CCW from `from` to `to`: a clockwise drag swaps them.
      const [from, to] = moved.sweep >= 0 ? [start, at] : [at, start];
      return finish({ id: '', kind: 'arc', c: first.ref, r: start.ref, from: from.ref, to: to.ref }, cancel(s));
    }
    default:
      return { state: s };
  }
}

/** The pointer left or the view moved under it: the next angle re-seeds, adding no sweep (its sign stays). */
export function dropCursor(s: DrawState): DrawState { return s.lastAngle === null ? s : { ...s, lastAngle: null }; }

const modTau = (x: number): number => ((x % TAU) + TAU) % TAU;

/** Rubber-band curves in mm: what the pending stroke would be if the next click landed here. */
export function preview(s: DrawState, cursor: Vec2, hover: Snap | null): Curve[] {
  const [first] = s.pending;
  if (!first) return [];
  const to = hover ? hover.p : cursor; // the point a click here would use
  if (s.tool === 'segment' || s.tool === 'line') return dist(first.p, to) > 0 ? [{ kind: 'seg', a: first.p, b: to }] : [];
  if (s.tool === 'circle' || (s.tool === 'arc' && s.pending.length === 1)) {
    const rad = dist(first.p, to);
    return rad > 0 ? [{ kind: 'arc', c: first.p, r: rad, t0: 0, t1: TAU }] : [];
  }
  if (s.tool === 'arc') {
    // The arc the click would commit: start to the end angle, in the direction of the accumulated sweep.
    const start = s.pending[1].p;
    const rad = dist(first.p, start);
    if (!(rad > 0) || dist(first.p, to) < SAME_MM) return [];
    const aS = angleAt(first.p, start), aE = angleAt(first.p, to);
    if (Math.abs(wrap(aE - aS)) < SAME_RAD) return [];
    if (drawMove(s, to).sweep >= 0) return [{ kind: 'arc', c: first.p, r: rad, t0: aS, t1: aS + modTau(aE - aS) }];
    return [{ kind: 'arc', c: first.p, r: rad, t0: aE, t1: aE + modTau(aS - aE) }];
  }
  return [];
}
