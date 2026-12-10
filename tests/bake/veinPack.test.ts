import { describe, expect, test } from 'vitest';
import { MARBLE_DEFAULT, veinParams } from '../../src/editor/material';
import { growVeins } from '../../src/bake/veins';
import { packVeins } from '../../src/bake/veinPack';
import { mulberry32 } from '../../src/kernel/fuzz';

const SLAB: [number, number] = [3200, 1600];

function segDist(px: number, py: number, s: Float32Array, i: number): number {
  const ax = s[8 * i], ay = s[8 * i + 1], bx = s[8 * i + 2], by = s[8 * i + 3];
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

describe('packVeins', () => {
  test.each([[1, 2], [1, 12], [7, 2], [7, 12]])('seed %d reach %d: every segment copy in reach is in the bin', (seed, reach) => {
    const net = growVeins({ ...veinParams(MARBLE_DEFAULT), seed, branching: 0.8 }, SLAB);
    const pk = packVeins(net, reach);
    const { nx, ny, starts, items } = pk.grid;
    const rng = mulberry32(seed * 31 + reach);
    for (let n = 0; n < 2000; n++) {
      let x = rng() * SLAB[0], y = rng() * SLAB[1];
      if (n < 200) { // near a seam
        if (n % 2) x = (rng() < 0.5 ? rng() * 5 : SLAB[0] - rng() * 5);
        else y = (rng() < 0.5 ? rng() * 5 : SLAB[1] - rng() * 5);
      }
      const b = Math.min(ny - 1, Math.floor(y / (SLAB[1] / ny))) * nx + Math.min(nx - 1, Math.floor(x / (SLAB[0] / nx)));
      const listed = new Set(items.subarray(starts[b], starts[b + 1]));
      for (let i = 0; i < pk.count; i++) {
        const half = Math.max(pk.segs[8 * i + 4], pk.segs[8 * i + 5]) / 2;
        if (segDist(x, y, pk.segs, i) <= reach + half) expect(listed.has(i)).toBe(true);
      }
    }
  });
  test('a reach per width lists each segment as far as its own width reaches', () => {
    const net = growVeins({ ...veinParams(MARBLE_DEFAULT), branching: 0.8 }, SLAB);
    const reach = (w: number): number => 2 * w + 1;
    const pk = packVeins(net, reach, 10);
    const { nx, ny, starts, items } = pk.grid;
    expect(nx).toBe(256); // 3200 / 10 is past the cap
    const rng = mulberry32(5);
    for (let n = 0; n < 1000; n++) {
      const x = rng() * SLAB[0], y = rng() * SLAB[1];
      const b = Math.min(ny - 1, Math.floor(y / (SLAB[1] / ny))) * nx + Math.min(nx - 1, Math.floor(x / (SLAB[0] / nx)));
      const listed = new Set(items.subarray(starts[b], starts[b + 1]));
      for (let i = 0; i < pk.count; i++) {
        if (segDist(x, y, pk.segs, i) <= reach(Math.max(pk.segs[8 * i + 4], pk.segs[8 * i + 5]))) expect(listed.has(i)).toBe(true);
      }
    }
  });
  test('tier and intensity decode', () => {
    const net = growVeins(veinParams(MARBLE_DEFAULT), SLAB);
    const pk = packVeins(net, 4);
    const tiers = new Set<number>();
    for (let i = 0; i < pk.count; i++) {
      const v = pk.segs[8 * i + 6], t = Math.floor(v / 2);
      tiers.add(t);
      expect(v - 2 * t).toBeGreaterThanOrEqual(0);
      expect(v - 2 * t).toBeLessThanOrEqual(1);
    }
    expect([...tiers].sort()).toEqual([0, 1, 2]);
  });
  test('small wrapping slab with reach > slab size packs periodic copies beyond ±1', () => {
    const small: [number, number] = [150, 150];
    const net = { slabMm: small, veins: [{ tier: 0 as const, pts: Float64Array.from([70, 70, 30, 1, 80, 75, 30, 1]) }] };
    const reach = 260; // > 1.7× slab width, so ±2 periodic copies still reach [0, 150)
    const pk = packVeins(net, reach, 50);
    const { nx, ny, starts, items } = pk.grid;
    expect(pk.count).toBeGreaterThan(9); // proves copies outside [-1, 1]² were emitted
    const rng = mulberry32(99);
    for (let n = 0; n < 300; n++) {
      const x = rng() * small[0], y = rng() * small[1];
      const b = Math.min(ny - 1, Math.floor(y / (small[1] / ny))) * nx + Math.min(nx - 1, Math.floor(x / (small[0] / nx)));
      const listed = new Set(items.subarray(starts[b], starts[b + 1]));
      for (let i = 0; i < pk.count; i++) {
        const half = Math.max(pk.segs[8 * i + 4], pk.segs[8 * i + 5]) / 2;
        if (segDist(x, y, pk.segs, i) <= reach + half) expect(listed.has(i)).toBe(true);
      }
    }
  });
});
