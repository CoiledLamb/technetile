// UI intents that wait on a later event carry the recipe they were made for (final review I1, M1,
// M2, M4): a change of the present cancels them.

import { describe, expect, test } from 'vitest';
import { builtIsPresent, fitAfterStarter, onBuild, onPresent } from '../../src/editor/deferred';
import { createHistory } from '../../src/editor/history';
import type { Built } from '../../src/editor/kernelClient';
import { GREY_CUBE, type Recipe } from '../../src/editor/recipe';

const r = (n: number): Recipe => ({ ...GREY_CUBE, geometry: { ...GREY_CUBE.geometry, skeleton: { ...GREY_CUBE.geometry.skeleton, cellMm: [100 + n, 100 + n] } } });
const builtOf = (x: Recipe): Built => ({ geometry: structuredClone(x.geometry), arrangement: {} as Built['arrangement'], snaps: [], cellSymmetries: [], ms: 0 });

describe('onPresent', () => {
  test('an intent survives only while its own recipe is the present', () => {
    const h = createHistory(r(0));
    h.commit(r(1));
    const t = { base: h.present(), text: 'mirror: 1 skipped' };
    expect(onPresent(t, h.present())).toBe(t);
    h.undo();
    expect(onPresent(t, h.present())).toBeNull(); // undo
    h.redo();
    expect(onPresent(t, structuredClone(h.present()))).toBeNull(); // equal, but another history entry
    h.commit(r(2));
    expect(onPresent(t, h.present())).toBeNull(); // any other commit
    expect(onPresent(null, h.present())).toBeNull();
  });
});

describe('onBuild', () => {
  const base = r(1);
  const t = { base };
  test('the build of the base, while it is the present, fires', () => {
    expect(onBuild(t, base, builtOf(base).geometry, true)).toBe('fire');
  });
  test('a build of some other recipe (an older one in flight) waits', () => {
    expect(onBuild(t, base, r(0).geometry, true)).toBe('wait');
    expect(onBuild(t, base, r(0).geometry, false)).toBe('wait');
  });
  test('a failed build of the base drops it', () => {
    expect(onBuild(t, base, base.geometry, false)).toBe('drop');
  });
  test('a present other than the base drops it', () => {
    expect(onBuild(t, r(2), r(2).geometry, true)).toBe('drop');
    expect(onBuild(t, r(2), base.geometry, true)).toBe('drop');
    expect(onBuild(null, base, base.geometry, true)).toBe('drop');
  });
});

describe('builtIsPresent (M1: a failure notice clears once the present is built)', () => {
  test('the latest build is of the present recipe', () => {
    expect(builtIsPresent(builtOf(r(0)), r(0))).toBe(true);
    expect(builtIsPresent(builtOf(r(0)), r(1))).toBe(false);
    expect(builtIsPresent(null, r(0))).toBe(false);
  });
  test('failed X, then undo back to the last good build W: the notice is stale', () => {
    const h = createHistory(r(0));
    const latest = builtOf(h.present()); // W built
    h.commit(r(1)); // X: its build fails, latest stays W
    expect(builtIsPresent(latest, h.present())).toBe(false);
    h.undo();
    expect(builtIsPresent(latest, h.present())).toBe(true);
  });
});

describe('fitAfterStarter (M2)', () => {
  test('the starter is already built: fit now, nothing waits', () => {
    expect(fitAfterStarter(r(1), builtOf(r(1)))).toBe('now');
  });
  test('otherwise it waits for the build of that starter, tied to it', () => {
    const s = r(1);
    const w = fitAfterStarter(s, builtOf(r(0)));
    expect(w).toEqual({ base: s });
    expect(w !== 'now' && w.base).toBe(s);
    expect(fitAfterStarter(s, null)).toEqual({ base: s });
  });
});
