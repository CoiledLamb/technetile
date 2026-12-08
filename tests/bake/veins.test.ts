import { describe, expect, test } from 'vitest';
import { MARBLE_DEFAULT, veinParams, type VeinParams } from '../../src/editor/material';
import { growVeins, slabSize, type Vein, type VeinNetwork } from '../../src/bake/veins';

const SLAB: [number, number] = [3200, 1600];
const P = veinParams(MARBLE_DEFAULT);
const grow = (patch: Partial<VeinParams> = {}): VeinNetwork => growVeins({ ...P, ...patch }, SLAB);
const tier = (n: VeinNetwork, t: number): Vein[] => n.veins.filter(v => v.tier === t);
const length = (v: Vein): number => {
  let s = 0;
  for (let k = 4; k < v.pts.length; k += 4) s += Math.hypot(v.pts[k] - v.pts[k - 4], v.pts[k + 1] - v.pts[k - 3]);
  return s;
};
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
const widths = (vs: Vein[]): number[] => vs.flatMap(v => Array.from({ length: v.pts.length / 4 }, (_, k) => v.pts[4 * k + 2]));

describe('growVeins', () => {
  test('deterministic per seed', () => {
    expect(grow()).toEqual(grow());
    expect(grow({ seed: 2 })).not.toEqual(grow());
  });
  test('veins 0 gives no main veins', () => expect(tier(grow({ veins: 0 }), 0)).toHaveLength(0));
  test('veins sets the main-vein count and leaves width alone', () => {
    const a = grow({ veins: 0.2 }), b = grow({ veins: 0.8 });
    expect(tier(b, 0).length).toBeGreaterThan(tier(a, 0).length);
    const ma = median(widths(tier(a, 0))), mb = median(widths(tier(b, 0)));
    expect(mb / ma).toBeGreaterThan(0.8);
    expect(mb / ma).toBeLessThan(1.25);
  });
  test('doubling widthMm roughly doubles the main-vein width', () => {
    const r = median(widths(tier(grow({ widthMm: 8 }), 0))) / median(widths(tier(grow({ widthMm: 4 }), 0)));
    expect(r).toBeGreaterThan(1.6);
    expect(r).toBeLessThan(2.4);
  });
  test('breccia adds sibling veins and hairlines and leaves the rest where it was', () => {
    const a = grow(), b = grow({ breccia: 1 });
    expect(tier(b, 0)).toEqual(tier(a, 0));
    const branchesOf = (n: VeinNetwork): Vein[] => tier(n, 1);
    expect(branchesOf(b).length).toBeGreaterThan(branchesOf(a).length);
    for (const v of branchesOf(a)) expect(branchesOf(b)).toContainEqual(v);
    expect(tier(b, 2).length).toBeGreaterThan(tier(a, 2).length);
  });
  test('branching 0 gives no branches or hairlines; more branching gives more length', () => {
    const n0 = grow({ branching: 0 });
    expect(tier(n0, 1).length + tier(n0, 2).length).toBe(0);
    const len = (n: VeinNetwork): number => [...tier(n, 1), ...tier(n, 2)].reduce((s, v) => s + length(v), 0);
    expect(len(grow({ branching: 0.8 }))).toBeGreaterThan(len(grow({ branching: 0.2 })));
  });
  test.each([0.2, 4, 40])('every width is in (0, 2 × widthMm] at widthMm %d', w => {
    for (const p of [{ widthMm: w }, { widthMm: w, veins: 1, branching: 1 }]) {
      const ws = widths(grow(p).veins);
      expect(Math.min(...ws)).toBeGreaterThan(0);
      expect(Math.max(...ws)).toBeLessThanOrEqual(2 * w);
    }
  });
  test('the slab has calm and busy regions', () => {
    let sum = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const per = new Float64Array(8);
      for (const v of grow({ seed }).veins) {
        for (let k = 4; k < v.pts.length; k += 4) {
          const x = ((v.pts[k] % SLAB[0]) + SLAB[0]) % SLAB[0], y = ((v.pts[k + 1] % SLAB[1]) + SLAB[1]) % SLAB[1];
          per[Math.min(1, Math.floor(y / 800)) * 4 + Math.min(3, Math.floor(x / 800))] += Math.hypot(v.pts[k] - v.pts[k - 4], v.pts[k + 1] - v.pts[k - 3]);
        }
      }
      sum += Math.max(...per) / Math.max(1, Math.min(...per));
    }
    expect(sum / 8).toBeGreaterThanOrEqual(2);
  });
  test('counts scale with the slab area', () => {
    const big = growVeins({ ...P, veins: 1, branching: 1 }, [6400, 3200]), small = growVeins({ ...P, veins: 1, branching: 1 }, SLAB);
    expect(tier(big, 0).length).toBe(4 * tier(small, 0).length);
    expect(tier(growVeins(P, [800, 800]), 0).length).toBeLessThan(tier(grow(), 0).length);
  });
  test('slabSize is the smallest whole multiple of the extent ≥ 3200 × 1600', () => {
    expect(slabSize([1500, 1200])).toEqual([4500, 2400]);
    expect(slabSize([3200, 1600])).toEqual([3200, 1600]);
    expect(slabSize([5000, 300])).toEqual([5000, 1800]);
  });
  test('timing', () => {
    const ts: number[] = [];
    for (let i = 0; i < 20; i++) { const t = performance.now(); growVeins(P, SLAB); ts.push(performance.now() - t); }
    console.log('growVeins median ms', median(ts).toFixed(2), 'veins', growVeins(P, SLAB).veins.length);
    expect(median(ts)).toBeLessThan(5);
  });
});
