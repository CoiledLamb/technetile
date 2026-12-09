// Select, edge roles, merge and guide promotion. Pure ES2022, no DOM; the pointer wiring and the
// popover live in src/ui. Every function returns the same recipe object when it changes nothing.

import { locateFace, type Arrangement, type EdgeRef, type EdgeRole, type Vec2 } from '../../kernel/index';
import { curveMid, hitEdge } from '../hit';
import { nextSeq, type Recipe } from '../recipe';
import { edgeErasures, nearOf, wholeStroke } from './erase';

/**
 * What a click picked, as torus ids. `faces` or `edges` is its whole congruence class, or just the
 * one piece when `single`. `face` is the clicked face (merge starts from it). `stroke` is the user
 * stroke under the cursor, if any (a guide offers the guide toggle).
 */
export interface Selection { faces: number[]; edges: number[]; single: boolean; face?: number; stroke?: string }

const userStroke = (id: string | undefined): string | undefined => (id !== undefined && id !== '' && !id.startsWith('sk.') ? id : undefined);

/** An edge within `reachMm` of the cursor wins (its edge class), else the face under it (its face class). */
export function selectAt(arr: Arrangement, r: Recipe, cursor: Vec2, single: boolean, reachMm: number, guidesHidden = false): Selection {
  const hit = hitEdge(arr, r, cursor, reachMm, guidesHidden ? () => true : undefined);
  if (hit?.kind === 'guide') return { faces: [], edges: [], single, stroke: userStroke(wholeStroke(hit)) };
  if (hit) {
    const cls = arr.classified.edgeClass[hit.torusEdge];
    const edges = single ? [hit.torusEdge] : arr.torus.edges.filter(e => arr.classified.edgeClass[e.id] === cls).map(e => e.id);
    return { faces: [], edges, single, stroke: userStroke(wholeStroke(hit)) };
  }
  const face = locateFace(arr, cursor);
  if (face < 0) return { faces: [], edges: [], single };
  const cls = arr.classified.faceClass[face];
  const faces = single ? [face] : arr.torus.faces.filter(f => arr.classified.faceClass[f.id] === cls).map(f => f.id);
  return { faces, edges: [], single, face };
}

/** One ref for a torus edge: the middle of its middle real piece, never a span boundary. */
function roleRef(r: Recipe, arr: Arrangement, torusEdge: number): EdgeRef | null {
  const real = arr.torus.edges[torusEdge].pieces.map(p => arr.planar.edges[p.edge]).filter(p => !p.virtual);
  if (real.length === 0) return null;
  const pe = real[Math.floor(real.length / 2)];
  return { stroke: pe.stroke, near: nearOf(r, curveMid(pe.curve)) };
}

const SAME_NEAR = 1e-9;
const sameRef = (a: EdgeRef, b: EdgeRef): boolean => a.stroke === b.stroke && Math.abs(a.near[0] - b.near[0]) <= SAME_NEAR && Math.abs(a.near[1] - b.near[1]) <= SAME_NEAR;

/**
 * Give every torus edge in `edges` the role: one entry each, all stamped alike. Edges that already
 * have it are skipped, and none left is a no-op (a missing entry resolves to 'joint', so `joint`
 * on a plain edge is one). A role entry made at this very spot since the last stroke or erasure
 * covers exactly this edge, so it is replaced instead of stacked; an older one stays and is
 * overridden (later entries win).
 */
export function setRole(r: Recipe, arr: Arrangement, edges: number[], role: EdgeRole): Recipe {
  const todo = [...new Set(edges)].filter(id => arr.torus.edges[id] !== undefined && arr.classified.edgeRoles[id] !== role);
  const refs = todo.map(id => roleRef(r, arr, id)).filter((x): x is EdgeRef => x !== null);
  if (refs.length === 0) return r;
  const seq = nextSeq(r);
  const g = r.geometry;
  const cut = Math.max(0, ...g.strokes.map(s => s.seq ?? 0), ...g.erasures.map(e => e.seq ?? 0));
  const kept = g.roles.filter(x => !(x.at.seq !== undefined && x.at.seq > cut && refs.some(f => sameRef(f, x.at))));
  return { ...r, geometry: { ...g, roles: [...kept, ...refs.map(f => ({ at: { ...f, seq }, role }))] } };
}

/** Erase every torus edge between faces a and b; one seq, so it is one edit. Nothing shared: the same recipe. */
export function mergeFaces(r: Recipe, arr: Arrangement, a: number, b: number): Recipe {
  if (a === b) return r;
  const shared = arr.torus.edges.filter(e => (e.left === a && e.right === b) || (e.left === b && e.right === a));
  const seq = nextSeq(r);
  const erasures = shared.flatMap(e => edgeErasures(r, arr, e.id, seq));
  return erasures.length === 0 ? r : { ...r, geometry: { ...r.geometry, erasures: [...r.geometry.erasures, ...erasures] } };
}

/** After a rebuild, a pending merge follows the face now under the click point; none there, it is off. */
export function rearm(armed: number | null, sel: Selection): number | null {
  return armed === null ? null : sel.face ?? null;
}

/**
 * Flip a user stroke between guide and drawn, keeping its seq: toggling twice is the identity, so
 * erasures stamped after it still see the cuts it makes. Becoming a guide drops the stroke's roles
 * (the kernel reports a role on a guide as a notice); its erasures stay, the kernel ignores them
 * silently on a guide. A skeleton line or unknown id: the same recipe.
 */
export function toggleGuide(r: Recipe, stroke: string): Recipe {
  const s = r.geometry.strokes.find(x => x.id === stroke);
  if (!s) return r;
  const g = r.geometry;
  const flip = (x: typeof s): typeof s => {
    if (x.id !== stroke) return x;
    const { guide: _guide, ...rest } = x;
    return (s.guide ? rest : { ...rest, guide: true }) as typeof s;
  };
  const roles = s.guide ? g.roles : g.roles.filter(x => x.at.stroke !== stroke);
  return { ...r, geometry: { ...g, roles, strokes: g.strokes.map(flip) } };
}
