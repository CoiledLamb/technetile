export type Vec2 = [number, number];
export type Rat = [number, number]; // [numerator, denominator], integers, denominator > 0
export type LatticeType = 'square' | 'triangle' | 'hexagon';

export interface Skeleton {
  lattice: LatticeType;
  cellMm: [number, number]; // square: [w, h] (h != w = oblong); triangle/hexagon: [edge, edge] (must be equal)
  rotationDeg: 0 | 30 | 45; // square: 0|45; triangle/hexagon: 0|30
  drop: Rat; // square only: [0,1] | [1,2] | [1,3]; triangle/hexagon: [0,1]
  intervals?: { x?: Rat; y?: Rat }; // square only: split position in (0,1) within the cell group, e.g. [2,3]
}

export type SnapRef =
  | { k: 'g'; i: number; j: number; u: Rat; v: Rat } // cell (i,j) + fraction (u,v) of basis a,b
  | { k: 'x'; a: string; b: string; near: Vec2 }; // intersection of strokes a,b nearest `near` (lattice coords, float)

export type Stroke =
  | { id: string; kind: 'seg'; p: SnapRef; q: SnapRef; guide?: boolean }
  | { id: string; kind: 'line'; p: SnapRef; q: SnapRef; guide?: boolean } // periodic; p,q must be 'g'
  | { id: string; kind: 'arc'; c: SnapRef; r: SnapRef; from?: SnapRef; to?: SnapRef; guide?: boolean }; // both or neither of from/to

export interface EdgeRef {
  stroke: string;
  near: Vec2; // lattice coords
}

export type EdgeRole = 'joint' | 'inlay' | 'groove';

export interface Geometry {
  skeleton: Skeleton;
  repeat: [number, number];
  strokes: Stroke[];
  erasures: EdgeRef[];
  roles: { at: EdgeRef; role: EdgeRole }[];
}