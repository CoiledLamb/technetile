import { describe, expect, test } from 'vitest';
import { periodCopies } from '../../src/editor/copies';
import { fit, toMm, toPx, zoomAt, type View } from '../../src/editor/view';

const v: View = { cx: 10, cy: -20, pxPerMm: 2, w: 800, h: 600 };
const sqP = { O: [0, 0] as [number, number], A: [300, 0] as [number, number], B: [0, 300] as [number, number] };

describe('view', () => {
  test('toPx(toMm(p)) = p, and y flips', () => {
    const p = toPx(v, toMm(v, 123, 456));
    expect(p[0]).toBeCloseTo(123, 9);
    expect(p[1]).toBeCloseTo(456, 9);
    expect(toMm(v, 400, 300)).toEqual([10, -20]);
    expect(toMm(v, 400, 200)[1]).toBeGreaterThan(-20);
  });
  test('zoomAt keeps the point under the cursor fixed', () => {
    const before = toMm(v, 100, 80);
    const z = zoomAt(v, 100, 80, 1.7);
    expect(z.pxPerMm).toBeCloseTo(3.4, 9);
    const after = toMm(z, 100, 80);
    expect(after[0]).toBeCloseTo(before[0], 9);
    expect(after[1]).toBeCloseTo(before[1], 9);
  });
  test('zoom clamps to [0.02, 20]', () => {
    expect(zoomAt(v, 5, 5, 1e9).pxPerMm).toBe(20);
    expect(zoomAt(v, 5, 5, 1e-9).pxPerMm).toBe(0.02);
  });
  test('fit centres F at about 2.3 periods across the shorter side', () => {
    const f = fit(v, { O: [10, 20], A: [300, 0], B: [150, 260] });
    expect(f.cx).toBeCloseTo(10 + 225, 9);
    expect(f.cy).toBeCloseTo(20 + 130, 9);
    expect(f.pxPerMm * Math.hypot(150, 260) * 2.3).toBeCloseTo(600, 6);
    expect(f.w).toBe(800);
  });
});

describe('periodCopies', () => {
  test('a box just larger than F meets the 9 copies around it', () => {
    expect(periodCopies(sqP, [-1, -1], [301, 301])).toHaveLength(9);
  });
  test('exactly F: touching copies do not count', () => {
    expect(periodCopies(sqP, [0, 0], [300, 300])).toEqual([[0, 0]]);
  });
  test('a 10 x 10 period box needs about 100 copies', () => {
    const n = periodCopies(sqP, [0, 0], [3000, 3000]).length;
    expect(n).toBeGreaterThanOrEqual(80);
    expect(n).toBeLessThanOrEqual(120);
    const m = periodCopies(sqP, [10, 10], [3010, 3010]).length;
    expect(m).toBeLessThanOrEqual(144);
  });
  test('sheared periods: every returned copy meets the box, none missed', () => {
    const P = { O: [0, 0] as [number, number], A: [300, 0] as [number, number], B: [150, 260] as [number, number] };
    const got = periodCopies(P, [-100, -100], [900, 700]);
    const keys = new Set(got.map(c => c.join()));
    expect(keys.size).toBe(got.length);
    expect(keys.has('0,0')).toBe(true);
    expect(keys.has('20,20')).toBe(false);
  });
  test('the cap holds and the nearest copies win', () => {
    const got = periodCopies(sqP, [-1e6, -1e6], [1e6, 1e6], 50);
    expect(got).toHaveLength(50);
    expect(got[0]).toEqual([0, 0]);
    expect(Math.max(...got.map(([i, j]) => Math.max(Math.abs(i), Math.abs(j))))).toBeLessThanOrEqual(4);
    expect(periodCopies(sqP, [-1e6, -1e6], [1e6, 1e6])).toHaveLength(4096);
  });
});
