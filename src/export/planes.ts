// Baked maps → single-channel planes, ready to pack into files. Each baked map is read back once and
// dropped; only the planes are kept (8-bit, height 16-bit), so a 4096² export holds about 200 MB on
// the CPU instead of a float copy of every map. Planes run from the image's top row: the baker's row 0
// is mm y 0, so rows are flipped once here and +y (the normal's green) points up the image (OpenGL).
// Pure apart from calling `read`.

import type { MapName } from '../bake/baker';
import { linearToSrgb } from '../editor/srgb';

export type PlaneName =
  | 'albedo.r' | 'albedo.g' | 'albedo.b'
  | 'normal.x' | 'normal.y.gl' | 'normal.y.dx' | 'normal.z'
  | 'roughness' | 'smoothness' | 'metalness' | 'ao' | 'height'
  | 'one';

/** The part of `BakedMaps` the exporter uses. */
export interface MapReader {
  size: [number, number];
  read(map: MapName, level: number): { w: number; h: number; data: Float32Array };
}

export interface HeightRange { minMm: number; maxMm: number }

export interface Planes {
  w: number; h: number;
  /** 8-bit planes are Uint8Array; 'height' is Uint16Array (0 = minMm, 65535 = maxMm). */
  get(p: PlaneName): Uint8Array | Uint16Array;
  heightRange(): HeightRange;
}

const q8 = (v: number): number => Math.min(255, Math.max(0, Math.round(v * 255)));
const q16 = (v: number): number => Math.min(65535, Math.max(0, Math.round(v * 65535)));

const SOURCE: Record<Exclude<PlaneName, 'one'>, MapName> = {
  'albedo.r': 'albedo', 'albedo.g': 'albedo', 'albedo.b': 'albedo',
  'normal.x': 'normal', 'normal.y.gl': 'normal', 'normal.y.dx': 'normal', 'normal.z': 'normal',
  roughness: 'surface', smoothness: 'surface', metalness: 'surface', ao: 'ao', height: 'height',
};

/** Planes over `maps`' base level. A map is read the first time one of its planes is asked for. */
export function planesOf(maps: MapReader): Planes {
  const [w, h] = maps.size;
  const n = w * h;
  const cache = new Map<PlaneName, Uint8Array | Uint16Array>();
  let range: HeightRange | null = null;

  /** Calls `f(dst, src)` for each texel, dst in top-first order, src the RGBA offset in the baker's rows. */
  const each = (data: Float32Array, f: (dst: number, src: number) => void): void => {
    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * w, dstRow = y * w;
      for (let x = 0; x < w; x++) f(dstRow + x, (srcRow + x) * 4);
    }
  };

  function load(map: MapName): void {
    const l = maps.read(map, 0);
    if (l.w !== w || l.h !== h) throw new Error(`${map} is ${l.w}×${l.h}, expected ${w}×${h}`);
    const d = l.data;
    if (map === 'albedo') {
      const r = new Uint8Array(n), g = new Uint8Array(n), b = new Uint8Array(n);
      each(d, (o, s) => { r[o] = q8(linearToSrgb(d[s])); g[o] = q8(linearToSrgb(d[s + 1])); b[o] = q8(linearToSrgb(d[s + 2])); });
      cache.set('albedo.r', r).set('albedo.g', g).set('albedo.b', b);
    } else if (map === 'normal') {
      const x = new Uint8Array(n), ygl = new Uint8Array(n), ydx = new Uint8Array(n), z = new Uint8Array(n);
      each(d, (o, s) => {
        let nx = 2 * d[s] - 1, ny = 2 * d[s + 1] - 1, nz = 2 * d[s + 2] - 1;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        x[o] = q8(0.5 * nx + 0.5); ygl[o] = q8(0.5 * ny + 0.5); ydx[o] = q8(0.5 - 0.5 * ny); z[o] = q8(0.5 * nz + 0.5);
      });
      cache.set('normal.x', x).set('normal.y.gl', ygl).set('normal.y.dx', ydx).set('normal.z', z);
    } else if (map === 'surface') {
      const r = new Uint8Array(n), s8 = new Uint8Array(n), m = new Uint8Array(n);
      each(d, (o, s) => { r[o] = q8(d[s + 1]); s8[o] = q8(1 - d[s + 1]); m[o] = q8(d[s + 2]); });
      cache.set('roughness', r).set('smoothness', s8).set('metalness', m);
    } else if (map === 'ao') {
      const a = new Uint8Array(n);
      each(d, (o, s) => { a[o] = q8(d[s]); });
      cache.set('ao', a);
    } else {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) { const v = d[i * 4]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const span = hi - lo;
      const out = new Uint16Array(n);
      // A flat floor (no grout, no bevel) is all piece top: 65535, span 0.
      each(d, (o, s) => { out[o] = span > 0 ? q16((d[s] - lo) / span) : 65535; });
      cache.set('height', out);
      range = { minMm: lo, maxMm: hi };
    }
  }

  return {
    w, h,
    get(p) {
      if (p === 'one') return new Uint8Array(n).fill(255);
      let v = cache.get(p);
      if (!v) { load(SOURCE[p]); v = cache.get(p)!; }
      return v;
    },
    heightRange() {
      if (!range) load('height');
      return range!;
    },
  };
}

/** Interleaves planes into one image's samples, in channel order. All 8-bit, or one 16-bit plane. */
export function interleave(planes: Planes, channels: PlaneName[]): Uint8Array | Uint16Array {
  const src = channels.map(c => planes.get(c));
  const n = planes.w * planes.h, k = src.length;
  if (k === 1) return src[0];
  if (src.some(s => s instanceof Uint16Array)) throw new Error('a 16-bit plane packs alone');
  const out = new Uint8Array(n * k);
  for (let c = 0; c < k; c++) { const s = src[c]; for (let i = 0; i < n; i++) out[i * k + c] = s[i]; }
  return out;
}
