// Builds a recipe the way a user would: every stroke from snaps the editor offers (snapsNear on the
// build of the recipe as it stands at that step) fed through drawClick, every erasure from the
// erase tool on the edge under the cursor. A construction that needs a snap the editor does not
// offer throws, so a starter rebuilt here is reachable with the editor's own tools.

import { hitEdge } from '../../src/editor/hit';
import type { Built } from '../../src/editor/kernelClient';
import type { Recipe } from '../../src/editor/recipe';
import { nearestSnap, snapsNear, type Snap } from '../../src/editor/snaps';
import { drawClick, drawMove, initDraw, toggleGuide, type DrawState } from '../../src/editor/tools/draw';
import { eraseEdge, eraseWhole } from '../../src/editor/tools/erase';
import { buildArrangement, fromLattice, intersectionSnapCandidates, type Arrangement, type Stroke, type Vec2 } from '../../src/kernel';

/** Points are lattice coordinates (cell units of the skeleton's basis), as recipes write them. */
export type Move =
  | { tool: 'segment'; at: Vec2[]; guide?: boolean } // a chain: n clicks make n − 1 strokes
  | { tool: 'line' | 'circle'; at: [Vec2, Vec2]; guide?: boolean }
  | { tool: 'arc'; at: [Vec2, Vec2, Vec2]; ccw: boolean; guide?: boolean } // centre, start, end; the drag's sense
  | { tool: 'erase'; at: Vec2; whole?: boolean };

const SNAP_REACH_MM = 2; // a click this close to the intended point; the editor's reach is wider
const ERASE_REACH_MM = 2;

/** What the kernel worker hands the editor: the arrangement plus the intersection snaps of F's box. */
export function builtOf(r: Recipe): Built {
  const arrangement = buildArrangement(r.geometry);
  const { O, A, B } = arrangement.domain;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]];
  const ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  const win: [Vec2, Vec2] = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
  return { geometry: r.geometry, arrangement, snaps: intersectionSnapCandidates(r.geometry, win), cellSymmetries: [], ms: 0 };
}

/** The snap a click at lattice point `at` lands on, or a throw when the editor offers none there. */
export function snapAt(r: Recipe, b: Built, at: Vec2, gridOnly = false): Snap {
  const p = fromLattice(r.geometry.skeleton, at);
  const s = nearestSnap(snapsNear(r, b, p, SNAP_REACH_MM, { gridOnly }), p);
  if (!s) throw new Error(`no snap offered at lattice [${at.join(', ')}]`);
  return s;
}

const withStroke = (r: Recipe, s: Stroke): Recipe => ({ ...r, geometry: { ...r.geometry, strokes: [...r.geometry.strokes, s] } });

function draw(r0: Recipe, m: Exclude<Move, { tool: 'erase' }>): Recipe {
  let r = r0;
  let b = builtOf(r);
  let s: DrawState = initDraw(m.tool);
  if (m.guide) s = toggleGuide(s);
  const click = (at: Vec2): void => {
    const out = drawClick(s, snapAt(r, b, at, m.tool === 'line'), r);
    s = out.state;
    if (out.stroke) { r = withStroke(r, out.stroke); b = builtOf(r); }
  };
  if (m.tool !== 'arc') {
    const before = r.geometry.strokes.length;
    for (const at of m.at) click(at);
    if (r.geometry.strokes.length - before !== (m.tool === 'segment' ? m.at.length - 1 : 1)) throw new Error(`${m.tool} made no stroke`);
    return r;
  }
  const [c, start, end] = m.at;
  click(c);
  click(start);
  // Drag round the centre from the start toward the end in the stated sense, in steps under 180°.
  const sk = r.geometry.skeleton;
  const pc = fromLattice(sk, c), ps = fromLattice(sk, start), pe = fromLattice(sk, end);
  const a0 = Math.atan2(ps[1] - pc[1], ps[0] - pc[0]);
  let d = Math.atan2(pe[1] - pc[1], pe[0] - pc[0]) - a0;
  if (m.ccw) { while (d <= 0) d += 2 * Math.PI; } else { while (d >= 0) d -= 2 * Math.PI; }
  const rad = Math.hypot(ps[0] - pc[0], ps[1] - pc[1]);
  for (let k = 1; k <= 12; k++) {
    const a = a0 + (d * k) / 12;
    s = drawMove(s, [pc[0] + rad * Math.cos(a), pc[1] + rad * Math.sin(a)]);
  }
  const n = r.geometry.strokes.length;
  click(end);
  if (r.geometry.strokes.length !== n + 1) throw new Error('arc made no stroke');
  return r;
}

function erase(r: Recipe, m: Extract<Move, { tool: 'erase' }>): Recipe {
  const arr: Arrangement = builtOf(r).arrangement;
  const hit = hitEdge(arr, r, fromLattice(r.geometry.skeleton, m.at), ERASE_REACH_MM);
  if (!hit) throw new Error(`nothing to erase at lattice [${m.at.join(', ')}]`);
  const next = hit.kind === 'edge' && !m.whole ? eraseEdge(r, hit) : eraseWhole(r, arr, hit);
  if (next === r) throw new Error(`erase at lattice [${m.at.join(', ')}] changed nothing`);
  return next;
}

/** The recipe a user gets by making `moves` in order on `base`. */
export function construct(base: Recipe, moves: Move[]): Recipe {
  return moves.reduce((r, m) => (m.tool === 'erase' ? erase(r, m) : draw(r, m)), base);
}
