// Packs a vein network into flat segment arrays plus a uniform bin grid over the slab, like the
// baker's edge bins (packEdges), so the marble shader reads only the veins near a point. Pure ES2022.

import type { VeinNetwork } from './veins';

export interface PackedVeins {
  slabMm: [number, number];
  /** 8 floats per segment copy, in slab mm: [ax, ay, bx, by, wa, wb, tier*2 + ia, ib]; ia ≤ 1, so tier = floor(v / 2). */
  segs: Float32Array;
  count: number;
  grid: { nx: number; ny: number; starts: Int32Array; items: Int32Array }; // bin (i,j) lists items[starts[j*nx+i] .. starts[j*nx+i+1])
}

const MAX_BINS = 256;

/**
 * Every segment copy within its reach of any point of the slab [0, W) × [0, H) is listed in each bin
 * that point falls in. A segment's reach is `reach(w, tier)` for its wider end's width w; a number r
 * means r + w/2. Segments are wrapped into the slab, with copies across each seam they reach. Bins are about
 * binMm a side (default: the largest reach), at most 256 a side.
 */
export function packVeins(net: VeinNetwork, reach: number | ((widthMm: number, tier: number) => number), binMm?: number): PackedVeins {
  const [W, H] = net.slabMm;
  const reachOf = typeof reach === 'number' ? (w: number, _t: number): number => reach + w / 2 : reach;
  let maxW = 0;
  for (const v of net.veins) for (let k = 2; k < v.pts.length; k += 4) maxW = Math.max(maxW, v.pts[k]);
  const size = Math.max(binMm ?? reachOf(maxW, 0), W / MAX_BINS, H / MAX_BINS, 1e-6);
  const nx = Math.min(MAX_BINS, Math.max(1, Math.ceil(W / size)));
  const ny = Math.min(MAX_BINS, Math.max(1, Math.ceil(H / size)));
  const bw = W / nx, bh = H / ny;

  const flat: number[] = [];
  const span: number[] = [];
  const nb = nx * ny;
  const starts = new Int32Array(nb + 1);
  let count = 0;
  for (const v of net.veins) {
    const p = v.pts;
    for (let k = 4; k < p.length; k += 4) {
      const ax0 = p[k - 4], ay0 = p[k - 3], bx0 = p[k], by0 = p[k + 1];
      const sx = Math.floor(ax0 / W) * W, sy = Math.floor(ay0 / H) * H;
      const ax1 = ax0 - sx, ay1 = ay0 - sy, bx1 = bx0 - sx, by1 = by0 - sy;
      const r = reachOf(Math.max(p[k - 2], p[k + 2]), v.tier);
      const ox0 = Math.ceil(-(Math.max(ax1, bx1) + r) / W), ox1 = Math.floor((W - (Math.min(ax1, bx1) - r)) / W);
      const oy0 = Math.ceil(-(Math.max(ay1, by1) + r) / H), oy1 = Math.floor((H - (Math.min(ay1, by1) - r)) / H);
      for (let oy = oy0; oy <= oy1; oy++) for (let ox = ox0; ox <= ox1; ox++) {
        const ax = ax1 + ox * W, ay = ay1 + oy * H, bx = bx1 + ox * W, by = by1 + oy * H;
        const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - r) / bw)), x1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx) + r) / bw));
        const y0 = Math.max(0, Math.floor((Math.min(ay, by) - r) / bh)), y1 = Math.min(ny - 1, Math.floor((Math.max(ay, by) + r) / bh));
        if (x0 > x1 || y0 > y1) continue;
        count++;
        flat.push(ax, ay, bx, by, p[k - 2], p[k + 2], v.tier * 2 + Math.min(1, p[k - 1]), p[k + 3]);
        span.push(x0, x1, y0, y1);
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) starts[y * nx + x + 1]++;
      }
    }
  }
  for (let b = 0; b < nb; b++) starts[b + 1] += starts[b];
  const items = new Int32Array(starts[nb]);
  const next = starts.slice(0, nb);
  for (let id = 0; id < count; id++) {
    const x0 = span[4 * id], x1 = span[4 * id + 1], y0 = span[4 * id + 2], y1 = span[4 * id + 3];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) items[next[y * nx + x]++] = id;
  }
  return { slabMm: [W, H], segs: Float32Array.from(flat), count, grid: { nx, ny, starts, items } };
}
