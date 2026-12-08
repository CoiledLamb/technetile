import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';
import { validateLibrary } from '../../src/editor/library';
import { builtinSlots } from '../../src/editor/slots';
import { createSlotStore } from '../../src/ui/slotStore';
import { askToKeep, loadPresetsFile, presetsFile } from '../../src/ui/presetFile';

const DIR = new URL('../../starters/library/', import.meta.url);
const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, DIR), 'utf8'));
const onDisk = readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'index.json');
const { entries } = validateLibrary(read('index.json'), Object.fromEntries(onDisk.map(f => [f, read(f)])));
const builtins = builtinSlots(entries);

class FakeStorage {
  m = new Map<string, string>();
  get length(): number { return this.m.size; }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.m.set(k, v); }
  removeItem(k: string): void { this.m.delete(k); }
}
const store = () => createSlotStore(new FakeStorage() as unknown as Storage, builtins, () => {}, undefined);
const cell = (w: number): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, cellMm: [w, w] } } });
const hex: Recipe = { ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, skeleton: { lattice: 'hexagon', cellMm: [300, 300], rotationDeg: 0, drop: [0, 1] } } };

test('backs up your own presets with their names, and nothing else', () => {
  const s = store();
  s.createOwn(cell(200), 'square', 'plain 2');
  const b = s.createOwn(cell(250), 'square', 'plain 3');
  s.rename(b, 'Big');
  const f = JSON.parse(presetsFile(s, builtins).text);
  expect(f.technetile).toBe('presets');
  expect(f.version).toBe(1);
  expect(f.presets.map((p: { name: string }) => p.name)).toEqual(['plain 2', 'Big']);
  expect(f.presets[1].recipe).toEqual(cell(250));
});

test('loading adds each preset as your own, under its lattice, and keeps the open preset', () => {
  const a = store();
  a.createOwn(cell(200), 'square', 'plain 2');
  a.createOwn(hex, 'square', 'Hexes');
  const file = presetsFile(a, builtins).text;
  const b = store();
  const open = b.index().open;
  expect(loadPresetsFile(b, file)).toEqual({ added: 2, skipped: 0 });
  expect(b.index().own.map(o => [o.auto, o.tab])).toEqual([['plain 2', 'square'], ['Hexes', 'hexagon']]);
  expect(b.recipe(b.index().own[1].id)).toEqual(hex);
  expect(b.index().open).toBe(open);
});

test('loading the same file twice adds nothing the second time', () => {
  const a = store();
  a.createOwn(cell(200), 'square', 'plain 2');
  const file = presetsFile(a, builtins).text;
  expect(loadPresetsFile(a, file)).toEqual({ added: 0, skipped: 0 });
  expect(a.index().own).toHaveLength(1);
});

test('an unreadable preset is skipped and counted; the rest load', () => {
  const s = store();
  const file = JSON.stringify({ technetile: 'presets', version: 1, presets: [
    { name: 'ok', recipe: cell(220) }, { name: 'bad', recipe: { version: 1 } }, 'junk',
  ] });
  expect(loadPresetsFile(s, file)).toEqual({ added: 1, skipped: 2 });
});

test('a preset with no usable name gets one', () => {
  const s = store();
  loadPresetsFile(s, JSON.stringify({ technetile: 'presets', version: 1, presets: [{ name: '  ', recipe: cell(220) }] }));
  expect(s.index().own[0].auto).toBe('Loaded 1');
});

test('a file that is not a technetile preset file changes nothing', () => {
  const s = store();
  for (const text of ['nope', '{}', JSON.stringify({ technetile: 'recipe', version: 1, presets: [] }),
    JSON.stringify({ technetile: 'presets', version: 2, presets: [] }), JSON.stringify(GREY_CUBE)]) {
    expect(loadPresetsFile(s, text)).toEqual({ error: 'bad file' });
  }
  expect(s.index().own).toHaveLength(0);
});

test('askToKeep asks the browser once, only with work to keep, and not when already kept', async () => {
  const calls: string[] = [];
  const nav = (kept: boolean) => ({ storage: {
    persisted: async () => { calls.push('persisted'); return kept; },
    persist: async () => { calls.push('persist'); return true; },
  } });
  const ask = askToKeep();
  ask(nav(false), false);
  await Promise.resolve(); await Promise.resolve();
  expect(calls).toEqual([]);
  ask(nav(false), true);
  ask(nav(false), true);
  await new Promise(r => setTimeout(r, 0));
  expect(calls).toEqual(['persisted', 'persist']);
  calls.length = 0;
  askToKeep()(nav(true), true);
  await new Promise(r => setTimeout(r, 0));
  expect(calls).toEqual(['persisted']);
  expect(() => askToKeep()({}, true)).not.toThrow();
});

test('backup counts own presets storage cannot read, and leaves their text in storage', () => {
  const storage = new FakeStorage();
  const a = createSlotStore(storage as unknown as Storage, builtins, () => {}, undefined);
  a.createOwn(cell(200), 'square', 'good');
  const bad = a.createOwn(cell(250), 'square', 'bad');
  storage.setItem(`technetile.slot.${bad}`, '{"version":9}');
  const b = createSlotStore(storage as unknown as Storage, builtins, () => {}, undefined);
  const f = presetsFile(b, builtins);
  expect(f.left).toBe(1);
  expect(JSON.parse(f.text).presets.map((p: { name: string }) => p.name)).toEqual(['good']);
  expect(storage.getItem(`technetile.slot.${bad}`)).toBe('{"version":9}');
});

test('a preset held only by a copy that may be discarded is still loaded', () => {
  const s = store();
  const copy = s.createOwn(cell(200), 'square', 'plain 2');
  const file = JSON.stringify({ technetile: 'presets', version: 1, presets: [{ name: 'kept', recipe: cell(200) }] });
  expect(loadPresetsFile(s, file, id => id === copy)).toEqual({ added: 1, skipped: 0 });
});

test('askToKeep survives a storage API that throws', () => {
  const nav = { storage: { persisted: () => { throw new Error('no'); }, persist: async () => true } };
  expect(() => askToKeep()(nav as never, true)).not.toThrow();
});
