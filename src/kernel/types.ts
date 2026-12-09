export type Vec2 = [number, number];
export type Rat = [number, number]; // [numerator, denominator], integers, denominator > 0
export type LatticeType = 'square' | 'triangle' | 'hexagon';

export interface Skeleton {
  lattice: LatticeType;
  cellMm: [number, number]; // square: [w, h] (h != w = oblong); triangle/hexagon: [edge, edge] (must be equal)
  rotationDeg: 0 | 30 | 45; // square: 0|45; triangle/hexagon: 0|30
  drop: Rat; // square only: [0,1] | [1,2] | [1,3] | [1,4]; triangle/hexagon: [0,1]
  intervals?: { x?: Rat; y?: Rat }; // square only: split position in (0,1) within the cell group, e.g. [2,3]
}

export type SnapRef =
  | { k: 'g'; i: number; j: number; u: Rat; v: Rat } // cell (i,j) + fraction (u,v) of basis a,b
  | { k: 'x'; a: string; b: string; near: Vec2 } // intersection of strokes a,b nearest `near` (lattice coords, float)
  // The point a fraction f along stroke s, in its period translate nearest `near`: a segment from p
  // to q, an arc from `from` to `to` counter-clockwise, a full circle counter-clockwise from the
  // skeleton's own x axis. A periodic line has none. Like x-snaps, it sees s before erasures.
  | { k: 'p'; s: string; f: Rat; near: Vec2 }
  // A fixed point at `near` (lattice coords): what an x- or p-snap becomes when the guide it hung
  // on is removed. It follows the lattice (cell size), not the strokes it once met.
  | { k: 'f'; near: Vec2 };

// `seq` (spec §12.4) is the edit stamp: a non-negative safe integer, one higher than any `seq`
// already in the recipe when the editor made the item. A stroke without `seq` counts as 0; an
// erasure, role or face ref without `seq` comes after every stroke. An erasure cuts its span only
// against strokes with a lower `seq` (see instantiate.ts).
export type Stroke =
  | { id: string; kind: 'seg'; p: SnapRef; q: SnapRef; guide?: boolean; seq?: number }
  | { id: string; kind: 'line'; p: SnapRef; q: SnapRef; guide?: boolean; seq?: number } // periodic through grid snaps p, q (both 'g')
  // Periodic through p (any snap kind) along dir: a primitive lattice direction in cells, so it repeats.
  | { id: string; kind: 'line'; p: SnapRef; dir: [number, number]; guide?: boolean; seq?: number }
  | { id: string; kind: 'arc'; c: SnapRef; r: SnapRef; from?: SnapRef; to?: SnapRef; guide?: boolean; seq?: number }; // both or neither of from/to

export interface EdgeRef {
  stroke: string;
  near: Vec2; // lattice coords
  seq?: number;
}

/** A face picked by a point (lattice coords) at edit `seq`. */
export interface FaceRef {
  near: Vec2;
  seq?: number;
}

export type EdgeRole = 'joint' | 'inlay' | 'groove';

export interface Geometry {
  skeleton: Skeleton;
  repeat: [number, number];
  strokes: Stroke[];
  erasures: EdgeRef[];
  roles: { at: EdgeRef; role: EdgeRole }[];
}
/** Grid snaps per cell edge: halves through sixths. */
export type SnapDensity = 2 | 3 | 4 | 5 | 6;
