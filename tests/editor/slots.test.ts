import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { validateLibrary } from '../../src/editor/library';
import {
  autoName, builtinSlots, emptyIndex, isYours, mergeIndex, plainRecipe, resolveStartup, slotName, tabOrder,
  type OwnSlot, type SlotId, type SlotIndex,
} from '../../src/editor/slots';
import { buildArrangement } from '../../src/kernel/index';

const DIR = new URL('../../starters/library/', import.meta.url);
const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, DIR), 'utf8'));
const onDisk = readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'index.json');
const { entries } = validateLibrary(read('index.json'), Object.fromEntries(onDisk.map(f => [f, read(f)])));
const builtins = builtinSlots(entries);

const own = (n: number, tab: OwnSlot['tab'] = 'square', name: string | null = null): OwnSlot => ({ id: `own-${n}`, name, auto: `Auto ${n}`, tab });
const index = (o: OwnSlot[], open: SlotId = 'plain-square', nextOwn = 1 + o.length): SlotIndex => ({ version: 1, open, own: o, nextOwn });
const withSnap = (r: Recipe, snapDensity: 2 | 3 | 4): Recipe => ({ ...r, snapDensity });

test('builtins: three plains, then the 20 starters, each in its lattice tab', () => {
  expect(entries).toHaveLength(20);
  expect(builtins).toHaveLength(23);
  expect(builtins.slice(0, 3).map(b => [b.id, b.kind, b.tab, b.name])).toEqual([
    ['plain-square', 'plain', 'square', 'plain'], ['plain-triangle', 'plain', 'triangle', 'plain'], ['plain-hexagon', 'plain', 'hexagon', 'plain'],
  ]);
  builtins.slice(3).forEach((b, i) => {
    expect(b).toEqual({ id: entries[i].file, kind: 'builtin', name: entries[i].name, tab: entries[i].lattice, recipe: entries[i].recipe });
  });
  expect(new Set(builtins.map(b => b.id)).size).toBe(23);
});

test('plainRecipe: the grey cube for square; triangle and hexagon change only the lattice', () => {
  expect(plainRecipe('square')).toEqual(GREY_CUBE);
  for (const tab of ['triangle', 'hexagon'] as const) {
    const r = plainRecipe(tab);
    expect(r).toEqual({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, lattice: tab } } });
    expect(buildArrangement(r.geometry).notices).toEqual([]);
  }
  expect(GREY_CUBE.geometry.skeleton.lattice).toBe('square');
});

test('autoName: "Herringbone 2", then 3; "Shared 1"; "Mine 1"', () => {
  expect(autoName('Herringbone', [], 'source')).toBe('Herringbone 2');
  expect(autoName('Herringbone', ['Herringbone 2'], 'source')).toBe('Herringbone 3');
  expect(autoName('Herringbone', ['Herringbone 3'], 'source')).toBe('Herringbone 2');
  expect(autoName('x', [], 'link')).toBe('Shared 1');
  expect(autoName('x', ['Shared 1'], 'link')).toBe('Shared 2');
  expect(autoName('x', [], 'migrated')).toBe('Mine 1');
});

test('tabOrder: plain, own newest first, built-ins in index order; yoursOnly keeps only yours', () => {
  const idx = index([own(1), own(2, 'triangle'), own(3), own(10)]);
  const sq = builtins.filter(b => b.tab === 'square' && b.kind === 'builtin').map(b => b.id);
  expect(tabOrder('square', builtins, idx, new Set(), false)).toEqual(['plain-square', 'own-10', 'own-3', 'own-1', ...sq]);
  expect(tabOrder('triangle', builtins, idx, new Set(), false).slice(0, 2)).toEqual(['plain-triangle', 'own-2']);
  const yours = new Set<SlotId>(['own-1', 'own-3', sq[1]]);
  expect(tabOrder('square', builtins, idx, yours, true)).toEqual(['own-3', 'own-1', sq[1]]);
  expect(tabOrder('all', builtins, idx, yours, false)).toEqual((['square', 'triangle', 'hexagon'] as const).flatMap(t => tabOrder(t, builtins, idx, yours, false)));
});

test('slotName: own uses name over auto; built-ins their name', () => {
  expect(slotName(own(1))).toBe('Auto 1');
  expect(slotName(own(1, 'square', 'Mine!'))).toBe('Mine!');
  expect(slotName(builtins[0])).toBe('plain');
});

test('isYours: own always; built-in only when stored differs from default', () => {
  const idx = index([own(1)]);
  const b = builtins[5];
  expect(isYours('own-1', idx, new Map(), builtins)).toBe(true);
  expect(isYours(b.id, idx, new Map(), builtins)).toBe(false);
  expect(isYours(b.id, idx, new Map([[b.id, b.recipe]]), builtins)).toBe(false);
  expect(isYours(b.id, idx, new Map([[b.id, withSnap(b.recipe, b.recipe.snapDensity === 4 ? 3 : 4)]]), builtins)).toBe(true);
  expect(isYours('plain-square', idx, new Map([['plain-square', withSnap(GREY_CUBE, 3)]]), builtins)).toBe(true);
});

describe('startup', () => {
  const r2 = withSnap(GREY_CUBE, 3);
  const r3 = withSnap(GREY_CUBE, 4);
  const stored = new Map<SlotId, Recipe>();
  const recipeOf = (id: SlotId): Recipe | null => stored.get(id) ?? builtins.find(b => b.id === id)?.recipe ?? null;

  test('a link equal to the open slot reopens it', () => {
    stored.clear(); stored.set('own-1', r2); stored.set('own-2', r2);
    const idx = index([own(1), own(2)], 'own-2');
    expect(resolveStartup(idx, structuredClone(r2), recipeOf, builtins)).toEqual({ open: 'own-2' });
  });

  test('a link equal to another slot opens it, own before built-in', () => {
    stored.clear(); stored.set('own-1', r2); stored.set('own-2', r2);
    const idx = index([own(1), own(2)], 'plain-square');
    expect(resolveStartup(idx, structuredClone(r2), recipeOf, builtins)).toEqual({ open: 'own-1' });
    stored.clear();
    const b = builtins[5];
    expect(resolveStartup(index([]), structuredClone(b.recipe), recipeOf, builtins)).toEqual({ open: b.id });
  });

  test('an unknown link creates an own slot', () => {
    stored.clear();
    expect(resolveStartup(index([own(1)]), r3, recipeOf, builtins)).toEqual({ create: { recipe: r3, from: 'link' } });
  });

  test("no link opens the index's open slot; an unknown open id falls back to plain-square", () => {
    stored.clear(); stored.set('own-1', r2);
    expect(resolveStartup(index([own(1)], 'own-1'), null, recipeOf, builtins)).toEqual({ open: 'own-1' });
    expect(resolveStartup(index([], builtins[7].id), null, recipeOf, builtins)).toEqual({ open: builtins[7].id });
    expect(resolveStartup(index([], 'own-9'), null, recipeOf, builtins)).toEqual({ open: 'plain-square' });
  });
});

test('mergeIndex: union of own slots by id, nextOwn = max + 1, deleted ids stay deleted', () => {
  const disk = index([own(1), own(2, 'square', 'Disk name'), own(3)], 'own-1', 4);
  const mine = index([own(2, 'square', 'My name'), own(5), own(6)], 'own-5', 5);
  const m = mergeIndex(disk, mine, new Set(['own-3', 'own-6']));
  expect(m.own.map(o => o.id)).toEqual(['own-1', 'own-2', 'own-5']);
  expect(m.own[1].name).toBe('My name');
  expect(m.open).toBe('own-5');
  expect(m.nextOwn).toBe(7);
  expect(m.version).toBe(1);
  expect(mergeIndex(index([own(1)], 'plain-square', 9), index([], 'plain-square', 2), new Set()).nextOwn).toBe(9);
});

test('emptyIndex opens plain-square with nothing own', () => {
  expect(emptyIndex()).toEqual({ version: 1, open: 'plain-square', own: [], nextOwn: 1 });
});
