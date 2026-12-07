import { describe, expect, test } from 'vitest';
import { buildArrangement } from '../../src/kernel/index';
import { nextWarning, noticeList, symmetryLabel, warnings } from '../../src/editor/status';
import type { Built } from '../../src/editor/kernelClient';
import { circleInTile, poured } from '../kernel/helpers';
import { starters } from './starters';

const arrOf = (name: string) => buildArrangement(starters.find(s => s.name === name)!.geometry);
const label = (name: string) => symmetryLabel(arrOf(name).classified);

describe('symmetryLabel', () => {
  test('stack bond D4, running bond D2, herringbone C2 (glide), trihex D6', () => {
    expect(label('stack-bond.json')).toBe('D4');
    expect(label('running-bond.json')).toBe('D2');
    expect(arrOf('herringbone.json').classified.reflection).toBe('glide');
    expect(label('herringbone.json')).toBe('C2');
    expect(label('trihex.json')).toBe('D6');
  });
  test('fish scale reads off the kernel starter table row: no rotationOrder pinned, so reflection decides D or C', () => {
    const c = arrOf('fish-scale.json').classified;
    expect(label('fish-scale.json')).toBe(`${c.reflection === 'mirror' ? 'D' : 'C'}${c.rotationOrder}`);
    expect(label('fish-scale.json')).toBe('D1'); // one mirror, no rotation
  });
});

describe('warnings', () => {
  test('poured + r145 disc: one sliver warning, width about 10 mm', () => {
    const w = warnings(buildArrangement({ ...circleInTile(145), erasures: poured().erasures }));
    expect(w).toHaveLength(1);
    expect(w[0].kind).toBe('sliver');
    expect(w[0].widthMm).toBeCloseTo(10, 0);
  });
  test('every starter but fish scale gives none; fish scale gives some', () => {
    for (const s of starters) {
      const w = warnings(buildArrangement(s.geometry));
      if (s.name === 'fish-scale.json') expect(w.length).toBeGreaterThan(0);
      else expect(w, s.name).toEqual([]);
    }
  });
  test('one per class, ordered by class', () => {
    const w = warnings(arrOf('fish-scale.json'));
    expect(w.map(x => x.cls)).toEqual([...new Set(w.map(x => x.cls))].sort((a, b) => a - b));
  });
});

describe('noticeList', () => {
  const built = (notices: string[]): Built => ({ geometry: starters[0].geometry, arrangement: { ...arrOf('stack-bond.json'), notices }, snaps: [], cellSymmetries: [], ms: 5 });
  test('timeout failure starts with timeout; other codes are kept', () => {
    expect(noticeList(null, { code: 'timeout', message: 'build over 2000 ms' }, [])[0]).toMatch(/^timeout/);
    expect(noticeList(null, { code: 'recipe-invalid', message: 'bad ref' }, [])[0]).toMatch(/^recipe-invalid/);
  });
  test('no line is longer than 60 characters', () => {
    const long = 'x'.repeat(200);
    const l = noticeList(built([long]), { code: 'recipe-invalid', message: long }, [long]);
    expect(l).toHaveLength(3);
    for (const s of l) expect(s.length).toBeLessThanOrEqual(60);
  });
  test('texture-period notice from the build is listed', () => {
    expect(noticeList(built(['texture period covers 90 cells (> 64)']), null, [])).toEqual(['texture period covers 90 cells (> 64)']);
  });
  test('nothing: empty', () => { expect(noticeList(null, null, [])).toEqual([]); });
});

describe('nextWarning', () => {
  const w = (cls: number) => ({ face: cls, cls, kind: 'sliver' as const, angleDeg: 1, widthMm: 1 });
  test('first when none selected, cycles, wraps, null when empty', () => {
    const ws = [w(0), w(2), w(5)];
    expect(nextWarning(ws, undefined)).toBe(ws[0]);
    expect(nextWarning(ws, 0)).toBe(ws[1]);
    expect(nextWarning(ws, 5)).toBe(ws[0]);
    expect(nextWarning(ws, 3)).toBe(ws[0]);
    expect(nextWarning([], 0)).toBeNull();
  });
});

test('torus face id equals its index (kernel torus.ts builds faces with parts.map((ps, id) => ...)); main.ts relies on it', () => {
  for (const s of starters) buildArrangement(s.geometry).torus.faces.forEach((f, i) => expect(f.id).toBe(i));
});
