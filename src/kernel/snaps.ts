import { lift } from './lattice';
import { rat, ratAdd, ratMul, ratSub } from './rational';
import type { Rat, Skeleton, SnapRef, Vec2 } from './types';

type GSnap = Extract<SnapRef, { k: 'g' }>;
type P = [Rat, Rat];

export function resolveGridSnap(s: Skeleton, r: GSnap): Vec2 {
  return lift(s, r.i, r.j, r.u, r.v);
}

const R = (n: number, d: number): Rat => rat(n, d);

/** Corner/centre/edge definitions of the cell polygon in (u,v), exact. */
function cellShape(s: Skeleton): { corners: P[]; centres: P[]; edges: [P, P][] } {
  if (s.lattice === 'square') {
    const d = rat(s.drop[0], s.drop[1]);
    const one = R(1, 1), zero = R(0, 1);
    const corners: P[] = [[zero, zero], [one, zero], [ratSub(one, d), one], [ratSub(zero, d), one]];
    const centres: P[] = [[ratSub(R(1, 2), ratMul(R(1, 2), d)), R(1, 2)]];
    return { corners, centres, edges: ring(corners) };
  }
  if (s.lattice === 'triangle') {
    const corners: P[] = [[R(0, 1), R(0, 1)], [R(1, 1), R(0, 1)], [R(1, 1), R(1, 1)], [R(0, 1), R(1, 1)]];
    const edges = ring(corners);
    edges.push([[R(1, 1), R(0, 1)], [R(0, 1), R(1, 1)]]);
    return { corners, centres: [[R(1, 3), R(1, 3)], [R(2, 3), R(2, 3)]], edges };
  }
  const corners: P[] = [
    [R(1, 3), R(1, 3)], [R(2, 3), R(-1, 3)], [R(1, 3), R(-2, 3)],
    [R(-1, 3), R(-1, 3)], [R(-2, 3), R(1, 3)], [R(-1, 3), R(2, 3)],
  ];
  return { corners, centres: [[R(0, 1), R(0, 1)]], edges: ring(corners) };
}

function ring(c: P[]): [P, P][] {
  return c.map((p, k) => [p, c[(k + 1) % c.length]] as [P, P]);
}

export function gridSnapCandidates(s: Skeleton, density: 2 | 3 | 4, cell: [number, number]): GSnap[] {
  const { corners, centres, edges } = cellShape(s);
  const pts: P[] = [...corners, ...centres];
  for (const [p, q] of edges) {
    for (let k = 1; k < density; k++) {
      const t = R(k, density);
      pts.push([
        ratAdd(p[0], ratMul(t, ratSub(q[0], p[0]))),
        ratAdd(p[1], ratMul(t, ratSub(q[1], p[1]))),
      ]);
    }
  }
  const seen = new Set<string>();
  const out: GSnap[] = [];
  for (const [u, v] of pts) {
    const key = `${u[0]}/${u[1]},${v[0]}/${v[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ k: 'g', i: cell[0], j: cell[1], u, v });
  }
  return out;
}
