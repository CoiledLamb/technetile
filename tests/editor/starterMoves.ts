// The moves that build the starters added on the triangle and hexagon lattices, as a user makes
// them in the editor (construct.ts drives the editor's own snaps, draw and erase tools). The files
// in starters/library/ are what these moves produce; reachable.test.ts holds them to it.
// Points are lattice coordinates of the skeleton's basis.

import type { Recipe } from '../../src/editor/recipe';
import type { Skeleton, Vec2 } from '../../src/kernel';
import type { Move } from './construct';

const blank = (lattice: 'triangle' | 'hexagon', cell: number, repeat: [number, number], snapDensity: 2 | 3 | 4 = 2): Recipe => ({
  version: 1,
  snapDensity,
  geometry: { skeleton: { lattice, cellMm: [cell, cell], rotationDeg: 0, drop: [0, 1] } as Skeleton, repeat, strokes: [], erasures: [], roles: [] },
});

/** The three arcs of the Reuleaux triangle on the up triangle at (i, j): each centred on a corner, from neighbour to neighbour. */
const reuleaux = ([i, j]: Vec2): Move[] => [
  { tool: 'arc', at: [[i, j], [i + 1, j], [i, j + 1]], ccw: true },
  { tool: 'arc', at: [[i + 1, j], [i, j + 1], [i, j]], ccw: true },
  { tool: 'arc', at: [[i, j + 1], [i, j], [i + 1, j]], ccw: true },
];
/** The up triangle's three edges (its chords), erased at their midpoints. */
const chords = ([i, j]: Vec2): Move[] => [
  { tool: 'erase', at: [i + 0.5, j] },
  { tool: 'erase', at: [i, j + 0.5] },
  { tool: 'erase', at: [i + 0.5, j + 0.5] },
];
// Every third up triangle: (i − j) ≡ 0 mod 3, so each down triangle takes one bulge, never two.
const THIRDS: Vec2[] = [[0, 0], [1, 1], [2, 2]];

export interface Construction { name: string; base: Recipe; moves: Move[] }

export const constructions: Record<string, Construction> = {
  'curved-triangles.json': {
    name: 'Curved triangles',
    base: blank('triangle', 200, [3, 3]),
    moves: [...THIRDS.flatMap(reuleaux), ...THIRDS.flatMap(chords)],
  },
  'chevron-bands.json': {
    name: 'Chevron bands',
    base: blank('triangle', 200, [1, 2]),
    // Row 0 keeps its / edges, row 1 its \ edges: the slants join into zigzags, the rungs stay.
    moves: [{ tool: 'erase', at: [0.5, 0.5] }, { tool: 'erase', at: [0, 1.5] }],
  },
  'kites.json': {
    name: 'Kites',
    base: blank('triangle', 300, [1, 1]),
    // Centre to centre across each edge's midpoint: the dual honeycomb.
    moves: [
      { tool: 'segment', at: [[2 / 3, -1 / 3], [1 / 3, 1 / 3], [2 / 3, 2 / 3]] },
      { tool: 'segment', at: [[1 / 3, 1 / 3], [-1 / 3, 2 / 3]] },
    ],
  },
  'hex-pentagons.json': {
    name: 'Hex pentagons',
    base: blank('hexagon', 200, [1, 1]),
    // Centre to alternate edge midpoints: each spoke meets the neighbour's edge square, never its spoke.
    moves: [
      { tool: 'segment', at: [[0, 0], [1 / 2, 0]] },
      { tool: 'segment', at: [[0, 0], [-1 / 2, 1 / 2]] },
      { tool: 'segment', at: [[0, 0], [0, -1 / 2]] },
    ],
  },
  'hex-penny.json': {
    name: 'Hex and penny',
    base: blank('hexagon', 200, [1, 1]),
    moves: [
      // A guide circle on a corner through the midpoint two edges round: its copies cross at half
      // an edge from every centre, the radius the penny needs (well inside the inradius).
      { tool: 'circle', at: [[1 / 3, 1 / 3], [-1 / 2, 1 / 2]], guide: true },
      { tool: 'circle', at: [[0, 0], [-1 / 3, 1 / 6]] },
    ],
  },
  'hex-truchet.json': {
    name: 'Hex Truchet',
    base: blank('hexagon', 200, [2, 1]),
    // Hexagons alternate which three corners carry arcs (midpoint to midpoint, radius half an edge).
    // Where two neighbours pick the same corner, their arcs are one 240° arc.
    moves: [
      { tool: 'arc', at: [[1 / 3, 1 / 3], [1 / 2, 0], [1 / 2, 1 / 2]], ccw: false },
      { tool: 'arc', at: [[2 / 3, -1 / 3], [1 / 2, 0], [1 / 2, -1 / 2]], ccw: false },
      { tool: 'arc', at: [[4 / 3, 1 / 3], [3 / 2, 1 / 2], [3 / 2, 0]], ccw: false },
      { tool: 'arc', at: [[5 / 3, -1 / 3], [3 / 2, 0], [3 / 2, -1 / 2]], ccw: true },
    ],
  },
};
