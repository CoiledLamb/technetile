// Packs a scene's exact edges, and their periodic copies over the texture rectangle, into flat arrays
// plus a uniform bin grid, so the baker's shader reads only the edges near a texel. Pure ES2022.

import { bbox, translate } from '../kernel/curves';
import { NO_RECT_NOTICE, type Arrangement, type Vec2 } from '../kernel/index';
import { periodCopies, curveOverflow } from './copies';
import type { Built } from './kernelClient';
import { sceneOf, type Scene } from './scene';

export interface PackedEdges {
  rect: { wMm: number; hMm: number };
  edges: Float32Array;   // 8 floats per edge copy, in mm: seg [0, role, ax, ay, bx, by, 0, 0]; arc [1, role, cx, cy, r, t0, t1, 0]
  count: number;         // edge copies
  grid: { nx: number; ny: number; starts: Int32Array; items: Int32Array }; // bin (i,j) lists items[starts[j*nx+i] .. starts[j*nx+i+1])
}

const ROLE = { joint: 0, inlay: 1, groove: 2 } as const;
const MAX_BINS = 256;

/** Every edge copy within reachMm of any point of [0, w] × [0, h] is listed in each bin that point falls in. */
export function packEdges(scene: Scene, period: { A: Vec2; B: Vec2 }, rect: { wMm: number; hMm: number }, reachMm: number): PackedEdges {
  const { wMm: w, hMm: h } = rect;
  const p = { A: period.A, B: period.B, O: [0, 0] as Vec2 };
  const all = scene.edges.flatMap(e => e.curves.map(c => ({ c, role: ROLE[e.role] })));
  // Curves are not clipped to F: copies whose parallelogram misses the box can still reach into it.
  const pad = reachMm + curveOverflow(all.map(e => e.c), p);
  const copies = periodCopies(p, [-pad, -pad], [w + pad, h + pad], Infinity);

  const size = Math.max(reachMm, w / MAX_BINS, h / MAX_BINS, 1e-6);
  const nx = Math.min(MAX_BINS, Math.max(1, Math.ceil(w / size)));
  const ny = Math.min(MAX_BINS, Math.max(1, Math.ceil(h / size)));
  const bw = w / nx, bh = h / ny;

  // A counting sort into flat arrays: up to 256² bins, so no array per bin.
  const flat: number[] = [];
  const span: number[] = []; // each kept copy's bins: x0, x1, y0, y1
  const nb = nx * ny;
  const starts = new Int32Array(nb + 1);
  let count = 0;
  for (const [i, j] of copies) {
    const v: Vec2 = [i * period.A[0] + j * period.B[0], i * period.A[1] + j * period.B[1]];
    for (const { c, role } of all) {
      const t = translate(c, v);
      const [lo, hi] = bbox(t);
      const x0 = Math.max(0, Math.floor((lo[0] - reachMm) / bw)), x1 = Math.min(nx - 1, Math.floor((hi[0] + reachMm) / bw));
      const y0 = Math.max(0, Math.floor((lo[1] - reachMm) / bh)), y1 = Math.min(ny - 1, Math.floor((hi[1] + reachMm) / bh));
      if (x0 > x1 || y0 > y1) continue;
      count++;
      if (t.kind === 'seg') flat.push(0, role, t.a[0], t.a[1], t.b[0], t.b[1], 0, 0);
      else flat.push(1, role, t.c[0], t.c[1], t.r, t.t0, t.t1, 0);
      span.push(x0, x1, y0, y1);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) starts[y * nx + x + 1]++;
    }
  }
  for (let b = 0; b < nb; b++) starts[b + 1] += starts[b];
  const items = new Int32Array(starts[nb]);
  const next = starts.slice(0, nb); // each bin's next free slot: ids land in ascending order
  for (let id = 0; id < count; id++) {
    const x0 = span[4 * id], x1 = span[4 * id + 1], y0 = span[4 * id + 2], y1 = span[4 * id + 3];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) items[next[y * nx + x]++] = id;
  }
  return { rect: { wMm: w, hMm: h }, edges: Float32Array.from(flat), count, grid: { nx, ny, starts, items } };
}

/** The kernel's notice that the arrangement has no texture period to bake (none, or a too large one). */
export function periodNotice(arr: Arrangement): string | null {
  return arr.notices.find(n => /texture period/.test(n)) ?? null;
}

/** The texture period a bake covers; null when the arrangement has none (or a too large one). */
export function bakeRect(built: Built): { wMm: number; hMm: number } | null {
  const arr = built.arrangement;
  if (arr.rect === null || periodNotice(arr) !== null) return null;
  return { wMm: arr.rect.wMm, hMm: arr.rect.hMm };
}

/** Why a build bakes nothing, in the kernel's own words; null when it bakes. */
export function bakeNote(built: Built): string | null {
  if (bakeRect(built) !== null) return null;
  return periodNotice(built.arrangement) ?? NO_RECT_NOTICE;
}

/** The built arrangement's edges packed over its texture period; null when it has none (or a too large one). */
export function packFor(built: Built, reachMm: number): PackedEdges | null {
  const rect = bakeRect(built);
  return rect && packEdges(sceneOf(built.arrangement), built.arrangement.period, rect, reachMm);
}
