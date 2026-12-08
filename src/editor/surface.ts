// The surface of a recipe: grout, bevel and the texture extent the map baker reads. Pure, no DOM.

import type { Recipe } from './recipe';

export type Bevel = 'square' | 'chamfer' | 'round' | 'pillow';
export interface Surface { groutMm: number; groutDepthMm: number; bevel: Bevel; bevelMm: number; extent?: [number, number] }

export const DEFAULT_SURFACE: Surface = { groutMm: 3, groutDepthMm: 2, bevel: 'chamfer', bevelMm: 1 };

export const GROOVE_W_MM = 3;
export const GROOVE_DEPTH_MM = 1.5;
export const INLAY_W_MM = 6;
export const AO_RADIUS_MM = 8;

/** Placeholder look until plan 4: sRGB as 8-bit integers, roughness and metal in 0-1. */
export interface PlaceholderMaterial { srgb: number; roughness: number; metal: number }
export const PLACEHOLDER: { piece: PlaceholderMaterial; grout: PlaceholderMaterial; inlay: PlaceholderMaterial } = {
  piece: { srgb: 128, roughness: 0.6, metal: 0 },
  grout: { srgb: 96, roughness: 0.9, metal: 0 },
  inlay: { srgb: 176, roughness: 0.4, metal: 0 },
};

const BEVELS: readonly string[] = ['square', 'chamfer', 'round', 'pillow'];
const inRange = (x: unknown, max: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max;
const isExtent = (x: unknown): x is [number, number] =>
  Array.isArray(x) && x.length === 2 && x.every(n => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 16);

/** A missing surface or field takes its default; anything out of range is refused. */
export function parseSurface(x: unknown): { surface: Surface } | { error: 'bad surface' } {
  const bad = { error: 'bad surface' } as const;
  if (x === undefined) return { surface: { ...DEFAULT_SURFACE } };
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return bad;
  const o = x as Record<string, unknown>;
  const groutMm = o.groutMm ?? DEFAULT_SURFACE.groutMm;
  const groutDepthMm = o.groutDepthMm ?? DEFAULT_SURFACE.groutDepthMm;
  const bevel = o.bevel ?? DEFAULT_SURFACE.bevel;
  const bevelMm = o.bevelMm ?? DEFAULT_SURFACE.bevelMm;
  if (!inRange(groutMm, 20) || !inRange(groutDepthMm, 10) || !inRange(bevelMm, 20)) return bad;
  if (typeof bevel !== 'string' || !BEVELS.includes(bevel)) return bad;
  const surface: Surface = { groutMm, groutDepthMm, bevel: bevel as Bevel, bevelMm };
  if (o.extent !== undefined) {
    if (!isExtent(o.extent)) return bad;
    surface.extent = [o.extent[0], o.extent[1]];
  }
  return { surface };
}

/** A `null` extent means auto. */
export function setSurface(r: Recipe, patch: Omit<Partial<Surface>, 'extent'> & { extent?: [number, number] | null }): { recipe: Recipe } | { error: string } {
  const s: Surface = { ...r.surface };
  if (patch.groutMm !== undefined) { if (!inRange(patch.groutMm, 20)) return { error: '0–20 mm' }; s.groutMm = patch.groutMm; }
  if (patch.bevelMm !== undefined) { if (!inRange(patch.bevelMm, 20)) return { error: '0–20 mm' }; s.bevelMm = patch.bevelMm; }
  if (patch.groutDepthMm !== undefined) { if (!inRange(patch.groutDepthMm, 10)) return { error: '0–10 mm' }; s.groutDepthMm = patch.groutDepthMm; }
  if (patch.bevel !== undefined) { if (!BEVELS.includes(patch.bevel)) return { error: 'bad bevel' }; s.bevel = patch.bevel; }
  if (patch.extent === null) delete s.extent;
  else if (patch.extent !== undefined) { if (!isExtent(patch.extent)) return { error: '1–16' }; s.extent = [patch.extent[0], patch.extent[1]]; }
  return { recipe: { ...r, surface: s } };
}

type Rect = { wMm: number; hMm: number };
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

export function autoExtent(rect: Rect): [number, number] {
  return [clamp(Math.round(1500 / rect.wMm), 1, 16), clamp(Math.round(1500 / rect.hMm), 1, 16)];
}

export function extentOf(s: Surface, rect: Rect): [number, number] { return s.extent ?? autoExtent(rect); }

/** Preview texture size: the long side 1024, the short side in multiples of 4. */
export function previewSize(rect: Rect, extent: [number, number]): [number, number] {
  const w = rect.wMm * extent[0], h = rect.hMm * extent[1];
  const short = (long: number, s: number): number => Math.max(4, Math.round(1024 * s / long / 4) * 4);
  return w >= h ? [1024, short(w, h)] : [short(h, w), 1024];
}

/** Pixels per metre along the long side. */
export function texelDensity(rect: Rect, extent: [number, number]): number {
  return Math.round(1024 / (Math.max(rect.wMm * extent[0], rect.hMm * extent[1]) / 1000));
}

/** How far a piece edge's influence reaches into the neighbour: half grout, the bevel, half the inlay. */
export function reachMm(s: Surface): number { return s.groutMm / 2 + s.bevelMm + INLAY_W_MM / 2; }

export function sameSurface(a: Surface, b: Surface): boolean {
  return a.groutMm === b.groutMm && a.groutDepthMm === b.groutDepthMm && a.bevel === b.bevel && a.bevelMm === b.bevelMm
    && a.extent?.[0] === b.extent?.[0] && a.extent?.[1] === b.extent?.[1];
}

/** The height channel's display range in mm: down to the deepest cut, the grout floor or the groove. */
export function heightRange(s: Surface): [number, number] {
  const d = Math.max(s.groutDepthMm, GROOVE_DEPTH_MM);
  return d > 0 ? [-d, 0] : [-1, 0];
}
