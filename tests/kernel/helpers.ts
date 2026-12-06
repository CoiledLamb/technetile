import type { Geometry, Rat, Skeleton, SnapRef, Stroke, Vec2 } from '../../src/kernel/types';

export const sq = (w: number, h: number): Skeleton => ({ lattice: 'square', cellMm: [w, h], rotationDeg: 0, drop: [0, 1] });
export const tri = (s: number): Skeleton => ({ lattice: 'triangle', cellMm: [s, s], rotationDeg: 0, drop: [0, 1] });
export const hex = (s: number): Skeleton => ({ lattice: 'hexagon', cellMm: [s, s], rotationDeg: 0, drop: [0, 1] });
export const g = (i: number, j: number, u: Rat, v: Rat): SnapRef => ({ k: 'g', i, j, u, v });

type ArcStroke = Extract<Stroke, { kind: 'arc' }>;

/** Spec §5.7 default geometry: square 300×300, 1×1 repeat, no strokes. */
export const greyCube = (): Geometry => ({ skeleton: sq(300, 300), repeat: [1, 1], strokes: [], erasures: [], roles: [] });
export const withStrokes = (geom: Geometry, strokes: Stroke[]): Geometry => ({ ...geom, strokes: [...geom.strokes, ...strokes] });
export const seg = (id: string, p: SnapRef, q: SnapRef): Stroke => ({ id, kind: 'seg', p, q });
export const line = (id: string, p: SnapRef, q: SnapRef): Stroke => ({ id, kind: 'line', p, q });
export const arc = (id: string, c: SnapRef, r: SnapRef): ArcStroke => ({ id, kind: 'arc', c, r });
export const xs = (a: string, b: string, near: Vec2): SnapRef => ({ k: 'x', a, b, near });
/** Full circle centred at the cell centre (150,150) with radius snap (650,150): r = 500 mm. */
export const bigArc500 = (): ArcStroke => arc('big', g(0, 0, [1, 2], [1, 2]), g(2, 0, [1, 6], [1, 2]));
