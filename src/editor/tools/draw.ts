// The drawing tools' state machine: clicks on snaps become strokes. Pure ES2022, no DOM; the
// pointer and keyboard code lives in src/ui/input.ts.

import type { Curve, Stroke, Vec2 } from '../../kernel/index';
import { nextSeq, type Recipe } from '../recipe';
import { normalizeStroke, type Snap } from '../snaps';

export type Tool = 'segment' | 'line' | 'circle' | 'arc' | 'erase' | 'select';
export interface DrawState {
  tool: Tool;
  guide: boolean;
  pending: Snap[];          // clicked so far: segment/line [p], circle [c], arc [c] or [c, start]
  sweep: number;            // arc after the start: the signed angle swept around the centre, rad (CCW positive)
  lastAngle: number | null; // arc after the start: the cursor's last angle around the centre
}

const TAU = 2 * Math.PI;
const SAME_MM = 1e-3;   // two snaps closer than this are the same point
const SAME_RAD = 1e-6;  // an arc end this close to the start angle is degenerate

export function initDraw(tool: Tool = 'segment'): DrawState {
  return { tool, guide: false, pending: [], sweep: 0, lastAngle: null };
}
/** Switching tool cancels whatever is pending; the guide flag stays. */
export function setTool(s: DrawState, tool: Tool): DrawState { return { ...initDraw(tool), guide: s.guide }; }
export function toggleGuide(s: DrawState): DrawState { return { ...s, guide: !s.guide }; }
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
      if (at.ref.k !== 'g') return { state: s }; // the kernel needs grid refs
      if (!first) return { state: { ...s, pending: [at] } };
      if (dist(first.p, at.p) < SAME_MM) return { state: s };
      return finish({ id: '', kind: 'line', p: first.ref, q: at.ref }, cancel(s));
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

/** Rubber-band curves in mm: what the pending stroke would be if the next click landed here. */
export function preview(s: DrawState, cursor: Vec2, hover: Snap | null): Curve[] {
  const [first] = s.pending;
  if (!first) return [];
  if (s.tool === 'segment' || s.tool === 'line') {
    const b = hover ? hover.p : cursor;
    return dist(first.p, b) > 0 ? [{ kind: 'seg', a: first.p, b }] : [];
  }
  if (s.tool === 'circle' || (s.tool === 'arc' && s.pending.length === 1)) {
    const rad = dist(first.p, cursor);
    return rad > 0 ? [{ kind: 'arc', c: first.p, r: rad, t0: 0, t1: TAU }] : [];
  }
  if (s.tool === 'arc') {
    const rad = dist(first.p, s.pending[1].p);
    const a0 = angleAt(first.p, s.pending[1].p);
    const sw = Math.max(-TAU, Math.min(TAU, s.sweep));
    if (!(rad > 0) || sw === 0) return [];
    return [sw > 0 ? { kind: 'arc', c: first.p, r: rad, t0: a0, t1: a0 + sw } : { kind: 'arc', c: first.p, r: rad, t0: a0 + sw, t1: a0 }];
  }
  return [];
}
