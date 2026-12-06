import type { Rat, Skeleton, SnapRef } from '../../src/kernel/types';

export const sq = (w: number, h: number): Skeleton => ({ lattice: 'square', cellMm: [w, h], rotationDeg: 0, drop: [0, 1] });
export const tri = (s: number): Skeleton => ({ lattice: 'triangle', cellMm: [s, s], rotationDeg: 0, drop: [0, 1] });
export const hex = (s: number): Skeleton => ({ lattice: 'hexagon', cellMm: [s, s], rotationDeg: 0, drop: [0, 1] });
export const g = (i: number, j: number, u: Rat, v: Rat): SnapRef => ({ k: 'g', i, j, u, v });
