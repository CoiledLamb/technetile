// The geometry of one period, ready to draw: faces grouped by torus face, real edges with their
// roles and exact curves, guides, and the repeat outline. Everything but the outline is in F (mm, untranslated); the
// canvas repeats it per period copy. Pure ES2022.

import { isSliver, isThin, sharpCorners } from '../kernel/index';
import type { Arrangement, Curve, EdgeRole, Vec2 } from '../kernel/index';

export interface Scene {
  faces: { id: number; cls: number; rings: Vec2[][]; sliver: boolean; thin: boolean }[]; // planar faces (ring + holes), grouped by torus face
  edges: { torusEdge: number; role: EdgeRole; curves: Curve[] }[];        // non-virtual planar edges, exact curves
  guides: Curve[];
  sharp: { face: number; at: Vec2 }[];                                    // corners under 15°, in F, with their torus face: the tip is marked, not the piece
  outline: Vec2[];                                                        // the period's parallelogram at the lattice origin
}

export function sceneOf(arr: Arrangement): Scene {
  const { planar, torus, classified, period } = arr;
  const faces = torus.faces.map(f => {
    const rings: Vec2[][] = [];
    for (const part of f.parts) {
      const pf = planar.faces[part.planarFace];
      if (pf.ring.length > 0) rings.push(pf.ring);
      for (const h of pf.holes) if (h.length > 0) rings.push(h);
    }
    return { id: f.id, cls: classified.faceClass[f.id] ?? 0, rings, sliver: isSliver(f), thin: isThin(f) };
  });
  const edges = torus.edges.map(e => ({
    torusEdge: e.id,
    role: classified.edgeRoles[e.id] ?? 'joint',
    curves: e.pieces.filter(p => !planar.edges[p.edge].virtual).map(p => planar.edges[p.edge].curve),
  }));
  // The repeat unit the user reads: one period at the lattice origin (a skeleton node), the same
  // base unit strokes normalise into. Not F: the kernel offsets F off every node on purpose.
  const { A, B } = period;
  const outline: Vec2[] = [[0, 0], [A[0], A[1]], [A[0] + B[0], A[1] + B[1]], [B[0], B[1]]];
  return { faces, edges, guides: arr.guides, outline, sharp: torus.faces.flatMap(f => sharpCorners(f).map(at => ({ face: f.id, at }))) };
}
