// Erase: one edge (an erasure per stroke it comes from) or a whole line. Pure ES2022, no DOM;
// the pointer and key wiring lives in src/ui/input.ts.

import { toLattice, type Arrangement, type SnapRef, type Stroke } from '../../kernel/index';
import { curveMid, type EdgeHit, type GuideHit } from '../hit';
import { nextSeq, type Recipe } from '../recipe';

/** Strokes that name `id` in one of their snap refs (an x-snap's a or b). */
function referencedBy(strokes: Stroke[], id: string): boolean {
  const names = (r: SnapRef | undefined): boolean => r !== undefined && r.k === 'x' && (r.a === id || r.b === id);
  return strokes.some(s => s.id !== id && (s.kind === 'arc' ? [s.c, s.r, s.from, s.to] : [s.p, s.q]).some(names));
}

/** The edge hit, erased: one erasure per contributing stroke at the edge's midpoint, all stamped alike. */
export function eraseEdge(r: Recipe, hit: EdgeHit): Recipe {
  if (hit.strokes.length === 0) return r;
  const near = toLattice(r.geometry.skeleton, hit.mid);
  const seq = nextSeq(r);
  const erasures = hit.strokes.map(stroke => ({ stroke, near: [near[0] + 0, near[1] + 0] as [number, number], seq }));
  return { ...r, geometry: { ...r.geometry, erasures: [...r.geometry.erasures, ...erasures] } };
}

const dropOf = (r: Recipe, id: string): Recipe => ({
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
    const near = toLattice(r.geometry.skeleton, curveMid(own.curve));
    erasures.push({ stroke: id, near: [near[0] + 0, near[1] + 0] as [number, number], seq });
  }
  return erasures.length === 0 ? r : { ...r, geometry: { ...r.geometry, erasures: [...r.geometry.erasures, ...erasures] } };
}

/**
 * Erase the whole line the hit belongs to. An edge from several strokes picks the newest user
 * stroke, else its skeleton line. A user stroke nothing refers to is deleted (with its erasures and
 * roles); a referenced one becomes a guide, stamped anew. A skeleton line gets erasures. A guide is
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
  const seq = nextSeq(r);
  const kept = dropOf(r, id).geometry;
  return { ...r, geometry: { ...kept, strokes: strokes.map(x => (x.id === id ? { ...x, guide: true, seq } : x)) } };
}
