// Erase: one edge (an erasure per stroke it comes from) or a whole line. Pure ES2022, no DOM;
// the pointer and key wiring lives in src/ui/input.ts.

import { toLattice, type Arrangement, type EdgeRef, type SnapRef, type Stroke, type Vec2 } from '../../kernel/index';
import { curveMid, spanPieces, type EdgeHit, type GuideHit } from '../hit';
import { nextSeq, type Recipe } from '../recipe';

/** Strokes that name `id` in one of their snap refs (an x-snap's a or b). */
export function referencedBy(strokes: Stroke[], id: string): boolean {
  const names = (r: SnapRef | undefined): boolean => r !== undefined && (r.k === 'x' ? r.a === id || r.b === id : r.k === 'p' && r.s === id);
  return strokes.some(s => s.id !== id && (s.kind === 'arc' ? [s.c, s.r, s.from, s.to] : 'dir' in s ? [s.p] : [s.p, s.q]).some(names));
}

/** A lattice `near` for a point in mm (no -0: it must survive JSON and deep equality). */
export function nearOf(r: Recipe, mid: Vec2): Vec2 {
  const near = toLattice(r.geometry.skeleton, mid);
  return [near[0] + 0, near[1] + 0];
}

/**
 * The erasures that remove one whole torus edge: for each span of its chain (the run spanPieces
 * returns), one ref per stroke the span carries, at the middle of one of its pieces, all stamped
 * `seq`. This is also what merging faces erases.
 */
export function edgeErasures(r: Recipe, arr: Arrangement, torusEdge: number, seq: number): EdgeRef[] {
  const te = arr.torus.edges[torusEdge];
  const out: EdgeRef[] = [];
  const done = new Set<number>();
  for (const p of te.pieces) {
    const pe = arr.planar.edges[p.edge];
    if (pe.virtual || done.has(p.edge)) continue;
    for (const id of spanPieces(arr, { torusEdge, planarEdge: p.edge })) done.add(id);
    const near = nearOf(r, curveMid(pe.curve));
    for (const stroke of new Set([pe.stroke, ...pe.mergedFrom])) out.push({ stroke, near, seq });
  }
  return out;
}

/** The edge hit, erased: one erasure per contributing stroke at the edge's midpoint, all stamped alike. */
export function eraseEdge(r: Recipe, hit: EdgeHit): Recipe {
  if (hit.strokes.length === 0) return r;
  const near = nearOf(r, hit.mid);
  const seq = nextSeq(r);
  const erasures = hit.strokes.map(stroke => ({ stroke, near, seq }));
  return { ...r, geometry: { ...r.geometry, erasures: [...r.geometry.erasures, ...erasures] } };
}

export const dropOf = (r: Recipe, id: string): Recipe => ({
  ...r,
  geometry: {
    ...r.geometry,
    strokes: r.geometry.strokes.filter(s => s.id !== id),
    erasures: r.geometry.erasures.filter(e => e.stroke !== id),
    roles: r.geometry.roles.filter(x => x.at.stroke !== id),
  },
});

/** A skeleton line is never deleted: it is erased along every torus edge that carries it. */
function eraseSkeleton(r: Recipe, arr: Arrangement, id: string): Recipe {
  const seq = nextSeq(r);
  const erasures = [];
  for (const e of arr.torus.edges) {
    if (!e.strokes.includes(id)) continue;
    const real = e.pieces.map(p => arr.planar.edges[p.edge]).filter(p => !p.virtual);
    const own = real.find(p => p.stroke === id || p.mergedFrom.includes(id)) ?? real[0];
    if (!own) continue;
    erasures.push({ stroke: id, near: nearOf(r, curveMid(own.curve)), seq });
  }
  return erasures.length === 0 ? r : { ...r, geometry: { ...r.geometry, erasures: [...r.geometry.erasures, ...erasures] } };
}

/**
 * Erase the whole line the hit belongs to. An edge from several strokes picks the newest user
 * stroke, else its skeleton line. A user stroke nothing refers to is deleted (with its erasures and
 * roles); a referenced one becomes a guide, keeping its seq. A skeleton line gets erasures. A guide is
 * deleted if unreferenced, else the recipe is returned as is.
 */
export function wholeStroke(hit: EdgeHit | GuideHit): string | undefined {
  return hit.kind === 'guide' ? hit.stroke : [...hit.strokes].reverse().find(s => !s.startsWith('sk.')) ?? hit.strokes[0];
}

export function eraseWhole(r: Recipe, arr: Arrangement, hit: EdgeHit | GuideHit): Recipe {
  const strokes = r.geometry.strokes;
  const id = wholeStroke(hit);
  if (id === undefined) return r;
  if (id.startsWith('sk.')) return eraseSkeleton(r, arr, id);
  const s = strokes.find(x => x.id === id);
  if (!s) return r;
  const used = referencedBy(strokes, id);
  if (!used) return dropOf(r, id);
  if (s.guide) return r;
  // It keeps its seq: that is its place in drawing history (as toggleGuide), so promoting it back
  // cuts the erasures made since exactly as before.
  const kept = dropOf(r, id).geometry;
  return { ...r, geometry: { ...kept, strokes: strokes.map(x => (x.id === id ? { ...x, guide: true } : x)) } };
}
