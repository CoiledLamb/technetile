// The starter library (spec §5.8) is data: every file in starters/library/ is read from disk, built,
// and held to its row in `contract`. A file without a row (or a row without a file) fails, so a new
// starter must declare its contract, but needs no code.

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { GREY_CUBE } from '../../src/editor/recipe';
import { validateLibrary } from '../../src/editor/library';
import { sceneOf } from '../../src/editor/scene';
import { buildArrangement } from '../../src/kernel/index';

interface Row {
  group: 'square' | 'trihex' | 'arcs';
  /** strokes + erasures: the number of edits the construction takes. */
  moves: number;
  rotationOrder: number;
  reflection: 'none' | 'glide' | 'mirror';
  /** Number of distinct face classes. */
  classes: number;
  /** Number of torus faces (pieces per period): a wrong radius with the same symmetry fails here. */
  faces: number;
  /** varietyHash, pinned where a construction was rebuilt and must stay the same arrangement. */
  hash?: string;
}

// One row per file, keyed by file name. The comment is the construction's Day move.
const contract: Record<string, Row> = {
  // square / oblong
  'running-bond.json': { group: 'square', moves: 0, rotationOrder: 2, reflection: 'mirror', classes: 1, faces: 1 }, // drop the oblong lattice by half a cell
  'herringbone.json': { group: 'square', moves: 8, rotationOrder: 2, reflection: 'glide', classes: 1, faces: 8 }, // intermit a square grid in a stepped diagonal
  'basketweave.json': { group: 'square', moves: 8, rotationOrder: 4, reflection: 'mirror', classes: 1, faces: 8 }, // intermit a square grid in alternating pairs
  'octagon-dot.json': { group: 'square', moves: 9, rotationOrder: 4, reflection: 'mirror', classes: 2, faces: 2 }, // guide arc through the centre gives the 45° cut; intermit the corners
  'modular-stone.json': { group: 'square', moves: 0, rotationOrder: 4, reflection: 'mirror', classes: 3, faces: 4 }, // split every cell at 2/3 both ways (intervals)
  // triangle / hex
  'hexagon.json': { group: 'trihex', moves: 0, rotationOrder: 6, reflection: 'mirror', classes: 1, faces: 1 }, // the hexagon lattice as it stands
  'hexagram-diaper.json': { group: 'trihex', moves: 3, rotationOrder: 6, reflection: 'mirror', classes: 3, faces: 10 }, // a second triangle net through the cell centre: stars on a rhombus ground
  'centre-triangle.json': { group: 'trihex', moves: 2, rotationOrder: 1, reflection: 'mirror', classes: 2, faces: 3 }, // two cuts from the top midpoint leave two acute leftovers
  'tumbling-blocks.json': { group: 'trihex', moves: 3, rotationOrder: 6, reflection: 'mirror', classes: 1, faces: 3 }, // three spokes to alternate corners: three rhombi per hexagon
  'trihex.json': { group: 'trihex', moves: 6, rotationOrder: 6, reflection: 'mirror', classes: 2, faces: 3 }, // intermit the six spokes round every other lattice point
  // arcs / circles
  'fish-scale.json': { group: 'arcs', moves: 4, rotationOrder: 1, reflection: 'mirror', classes: 1, faces: 1, hash: '182765bf' }, // on the 30° triangle lattice, an arc from one corner through its neighbours, top third kept: scales cross at 60°
  'interlaced-circles.json': { group: 'arcs', moves: 4, rotationOrder: 6, reflection: 'mirror', classes: 2, faces: 4 }, // each hexagon's circumcircle; neighbours interlace into petals, intermit the hexagon
  'quatrefoil.json': { group: 'arcs', moves: 12, rotationOrder: 4, reflection: 'mirror', classes: 2, faces: 5, hash: '76ee580d' }, // four guide circles round every other grid crossing; lobe arcs from cusp to cusp; intermit the grid inside
  'circles-diagonals.json': { group: 'arcs', moves: 3, rotationOrder: 4, reflection: 'mirror', classes: 2, faces: 12 }, // a circle on every crossing, cut by both diagonals
  'wave-bond.json': { group: 'arcs', moves: 4, rotationOrder: 1, reflection: 'mirror', classes: 1, faces: 1 }, // running bond whose bed joints swing as crest and trough arcs
};

const DIR = new URL('../../starters/library/', import.meta.url);
const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, DIR), 'utf8'));
const onDisk = readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'index.json').sort();
const index = read('index.json');
const files = Object.fromEntries(onDisk.map(f => [f, read(f)]));
const { entries, errors } = validateLibrary(index, files);

test('every library file has a contract row, and every row a file', () => {
  expect(onDisk).toEqual(Object.keys(contract).sort());
});

test('the index lists every file once and every file parses as a Recipe', () => {
  expect(errors).toEqual([]);
  expect(entries.map(e => e.file).sort()).toEqual(onDisk);
});

test('the groups balance 5/5/5', () => {
  const count = (g: string): number => entries.filter(e => e.group === g).length;
  expect([count('square'), count('trihex'), count('arcs')]).toEqual([5, 5, 5]);
});

test('every hash is distinct, and none is the grey cube', () => {
  const hashes = entries.map(e => buildArrangement(e.recipe.geometry).hash);
  expect(new Set(hashes).size).toBe(entries.length);
  expect(hashes).not.toContain(buildArrangement(GREY_CUBE.geometry).hash);
});

describe.each(entries.map(e => [e.file, e] as const))('starter %s', (file, entry) => {
  const row = contract[file];

  test('matches its contract row', () => {
    expect(row, `no contract row for ${file}`).toBeDefined();
    expect(entry.group).toBe(row.group);
    const g = entry.recipe.geometry;
    expect(g.strokes.length + g.erasures.length).toBe(row.moves);
    const a = buildArrangement(g);
    expect(a.classified.rotationOrder).toBe(row.rotationOrder);
    expect(a.classified.reflection).toBe(row.reflection);
    expect(new Set(a.classified.faceClass).size).toBe(row.classes);
    expect(a.torus.faces).toHaveLength(row.faces);
    if (row.hash !== undefined) expect(a.hash).toBe(row.hash);
  });

  test('builds with no notices, no sliver warnings and no dangling edges', () => {
    const a = buildArrangement(entry.recipe.geometry);
    expect(a.notices).toEqual([]);
    expect(sceneOf(a).faces.filter(f => f.sliver).map(f => f.id)).toEqual([]); // the editor's own warning
    expect(a.torus.edges.filter(e => e.dangling).map(e => e.strokes)).toEqual([]);
  });
});

describe('validateLibrary', () => {
  const ok = { name: 'A', group: 'arcs', recipe: GREY_CUBE };
  test('a valid library loads in index order', () => {
    const r = validateLibrary(['b.json', 'a.json'], { 'a.json': ok, 'b.json': { ...ok, name: 'B' } });
    expect(r.errors).toEqual([]);
    expect(r.entries.map(e => e.name)).toEqual(['B', 'A']);
  });
  test.each([
    ['index not a list', 'x', {}, 'index: bad shape'],
    ['listed file missing', ['a.json'], {}, 'a.json: missing'],
    ['file not in index', [], { 'a.json': ok }, 'a.json: not in index'],
    ['listed twice', ['a.json', 'a.json'], { 'a.json': ok }, 'a.json: listed twice'],
    ['bad group', ['a.json'], { 'a.json': { ...ok, group: 'stars' } }, 'a.json: bad group'],
    ['no name', ['a.json'], { 'a.json': { ...ok, name: '' } }, 'a.json: bad name'],
    ['bad recipe', ['a.json'], { 'a.json': { ...ok, recipe: { version: 1, geometry: {} } } }, 'a.json: bad geometry: recipe-invalid'],
    ['repeated name', ['a.json', 'b.json'], { 'a.json': ok, 'b.json': ok }, 'b.json: name A repeated'],
  ])('%s is an error, never a throw', (_n, idx, fs, err) => {
    const r = validateLibrary(idx, fs as Record<string, unknown>);
    expect(r.errors).toContain(err);
  });
});
