import { expect, test } from 'vitest';
import { createHistory } from '../../src/editor/history';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';

const r = (n: number): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, cellMm: [100 + n, 100 + n] } } });

test('no-op commit returns false', () => {
  const h = createHistory(GREY_CUBE);
  expect(h.commit(structuredClone(GREY_CUBE))).toBe(false);
  expect(h.canUndo()).toBe(false);
  expect(h.present()).toBe(GREY_CUBE);
});

test('undo/redo round-trip', () => {
  const h = createHistory(r(0));
  h.commit(r(1));
  expect(h.undo()).toEqual(r(0));
  expect(h.canRedo()).toBe(true);
  expect(h.redo()).toEqual(r(1));
  expect(h.present()).toEqual(r(1));
  expect(h.undo()).toEqual(r(0));
  expect(h.undo()).toBeNull();
  expect(h.redo()).toEqual(r(1));
  expect(h.redo()).toBeNull();
});

test('a new commit clears redo', () => {
  const h = createHistory(r(0));
  h.commit(r(1));
  h.undo();
  h.commit(r(2));
  expect(h.canRedo()).toBe(false);
  expect(h.redo()).toBeNull();
});

test('201 commits keep 200 undo steps', () => {
  const h = createHistory(r(0));
  for (let i = 1; i <= 201; i++) h.commit(r(i));
  let n = 0;
  while (h.undo()) n++;
  expect(n).toBe(200);
  expect(h.present()).toEqual(r(1));
});

test('a gesture collapses into one undo step', () => {
  const h = createHistory(r(0));
  h.begin();
  expect(h.commit(r(1))).toBe(true);
  h.commit(r(2));
  h.commit(r(3));
  expect(h.present()).toEqual(r(3));
  h.end();
  expect(h.undo()).toEqual(r(0));
  expect(h.canUndo()).toBe(false);
  expect(h.redo()).toEqual(r(3));
});

test('an empty gesture adds no step', () => {
  const h = createHistory(r(0));
  h.begin();
  h.end();
  expect(h.canUndo()).toBe(false);
});

test('undo inside a gesture closes it', () => {
  const h = createHistory(r(0));
  h.commit(r(1));
  h.begin();
  h.commit(r(2));
  expect(h.undo()).toEqual(r(1));
  h.end();
  expect(h.present()).toEqual(r(1));
});

test('gesturing is true between begin and end', () => {
  const h = createHistory(r(0));
  expect(h.gesturing()).toBe(false);
  h.begin();
  expect(h.gesturing()).toBe(true);
  h.commit(r(1));
  expect(h.gesturing()).toBe(true);
  h.end();
  expect(h.gesturing()).toBe(false);
  h.begin();
  h.undo(); // undo closes the gesture
  expect(h.gesturing()).toBe(false);
});
