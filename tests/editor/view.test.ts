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
  test('fit centres the repeat outline (the period at the lattice origin, not F) at about 2.3 periods across the shorter side', () => {
    const f = fit(v, { O: [10, 20], A: [300, 0], B: [150, 260] });
    expect(f.cx).toBeCloseTo(225, 9);
    expect(f.cy).toBeCloseTo(130, 9);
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
  // Independent oracle: overlap of the open parallelogram and the open box by clipping the
  // parallelogram polygon against the box (Sutherland-Hodgman) and testing for positive area.
  const overlaps = (P: { O: [number, number]; A: [number, number]; B: [number, number] }, i: number, j: number, lo: [number, number], hi: [number, number]): boolean => {
    const x = P.O[0] + i * P.A[0] + j * P.B[0], y = P.O[1] + i * P.A[1] + j * P.B[1];
    let poly: [number, number][] = [[x, y], [x + P.A[0], y + P.A[1]], [x + P.A[0] + P.B[0], y + P.A[1] + P.B[1]], [x + P.B[0], y + P.B[1]]];
    const clip = (keep: (p: [number, number]) => number): void => {
      const out: [number, number][] = [];
      poly.forEach((p, n) => {
        const q = poly[(n + 1) % poly.length];
        const dp = keep(p), dq = keep(q);
        if (dp >= 0) out.push(p);
        if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); }
      });
      poly = out;
    };
    clip(p => p[0] - lo[0]); clip(p => hi[0] - p[0]); clip(p => p[1] - lo[1]); clip(p => hi[1] - p[1]);
    let area = 0;
    poly.forEach((p, n) => { const q = poly[(n + 1) % poly.length]; area += p[0] * q[1] - q[0] * p[1]; });
    return Math.abs(area) / 2 > 1e-6;
  };
  test.each([
    ['hex/tri', { O: [12, -7], A: [300, 0], B: [150, 259.8076211353316] }],
    ['strongly sheared', { O: [-40, 25], A: [300, 40], B: [290, 120] }],
    ['rotated', { O: [0, 0], A: [212.13, 212.13], B: [-212.13, 212.13] }],
  ] as const)('%s: exactly the copies that overlap the box, none missed', (_n, PP) => {
    const P = { O: [...PP.O] as [number, number], A: [...PP.A] as [number, number], B: [...PP.B] as [number, number] };
    for (const [lo, hi] of [[[-100, -100], [900, 700]], [[250, 30], [330, 90]], [[-1500, 200], [1500, 260]]] as [[number, number], [number, number]][]) {
      const got = periodCopies(P, lo, hi);
      const keys = new Set(got.map(c => c.join()));
      expect(keys.size).toBe(got.length);
      const want = new Set<string>();
      for (let i = -40; i <= 40; i++) for (let j = -40; j <= 40; j++) if (overlaps(P, i, j, lo, hi)) want.add(`${i},${j}`);
      expect([...keys].sort()).toEqual([...want].sort());
    }
  });
  test('the cap holds and the nearest copies win', () => {
    const got = periodCopies(sqP, [-1e6, -1e6], [1e6, 1e6], 50);
    expect(got).toHaveLength(50);
    expect(got[0]).toEqual([0, 0]);
    expect(Math.max(...got.map(([i, j]) => Math.max(Math.abs(i), Math.abs(j))))).toBeLessThanOrEqual(4);
    expect(periodCopies(sqP, [-1e6, -1e6], [1e6, 1e6])).toHaveLength(4096);
  });
});

test('zooming out stops where the shorter side of the repeat still takes MIN_PERIOD_PX', async () => {
  const { minScale, MIN_PERIOD_PX } = await import('../../src/editor/view');
  const period = { A: [600, 0] as [number, number], B: [0, 300] as [number, number], O: [0, 0] as [number, number] };
  const min = minScale(period);
  expect(min).toBeCloseTo(MIN_PERIOD_PX / 300);
  const v = { cx: 0, cy: 0, pxPerMm: 1, w: 800, h: 600 };
  const z = zoomAt(v, 400, 300, 1e-6, min);
  expect(z.pxPerMm).toBeCloseTo(min);
  expect(zoomAt(v, 5, 5, 1e9, min).pxPerMm).toBe(20);
  // a huge repeat falls back to the absolute floor; a tiny one never passes the zoom-in limit
  expect(minScale({ ...period, A: [1e6, 0], B: [0, 1e6] })).toBe(0.02);
  expect(minScale({ ...period, A: [0.5, 0], B: [0, 0.5] })).toBe(20);
});
