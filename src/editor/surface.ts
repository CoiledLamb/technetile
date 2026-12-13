// The surface of a recipe: grout, bevel and the texture extent the map baker reads. Pure, no DOM.

import type { Recipe } from './recipe';

export type Bevel = 'square' | 'chamfer' | 'round' | 'pillow' | 'cove' | 'ogee' | 'step';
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

/** In the picker's order. */
export const BEVELS: readonly Bevel[] = ['square', 'chamfer', 'round', 'pillow', 'cove', 'ogee', 'step'];
const isBevel = (x: unknown): x is Bevel => typeof x === 'string' && (BEVELS as readonly string[]).includes(x);
const inRange = (x: unknown, max: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max;
const isExtent = (x: unknown): x is [number, number] =>
  Array.isArray(x) && x.length === 2 && x.every(n => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 16);

/** A missing surface or field takes its default; anything out of range, or null, is refused. */
export function parseSurface(x: unknown): { surface: Surface } | { error: 'bad surface' } {
  const bad = { error: 'bad surface' } as const;
  if (x === undefined) return { surface: { ...DEFAULT_SURFACE } };
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return bad;
  const o = x as Record<string, unknown>;
  const field = <K extends keyof Surface>(k: K): unknown => (o[k] === undefined ? DEFAULT_SURFACE[k] : o[k]);
  const groutMm = field('groutMm'), groutDepthMm = field('groutDepthMm'), bevel = field('bevel'), bevelMm = field('bevelMm');
  if (!inRange(groutMm, 20) || !inRange(groutDepthMm, 10) || !inRange(bevelMm, 20)) return bad;
  if (!isBevel(bevel)) return bad;
  const surface: Surface = { groutMm, groutDepthMm, bevel, bevelMm };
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
  if (patch.bevel !== undefined) { if (!isBevel(patch.bevel)) return { error: 'bad bevel' }; s.bevel = patch.bevel; }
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

/** The preview texture's long side, px. */
const PREVIEW_LONG_PX = 1024;

/** Preview texture size: the long side PREVIEW_LONG_PX, the short side in multiples of 4. */
export function previewSize(rect: Rect, extent: [number, number]): [number, number] {
  const w = rect.wMm * extent[0], h = rect.hMm * extent[1];
  const short = (long: number, s: number): number => Math.max(4, Math.round(PREVIEW_LONG_PX * s / long / 4) * 4);
  return w >= h ? [PREVIEW_LONG_PX, short(w, h)] : [short(h, w), PREVIEW_LONG_PX];
}

/** The preview's pixels per metre along the long side. */
export function texelDensity(rect: Rect, extent: [number, number]): number {
  return Math.round(PREVIEW_LONG_PX / (Math.max(rect.wMm * extent[0], rect.hMm * extent[1]) / 1000));
}

/** How far a piece edge's influence reaches into the neighbour: half grout, the bevel, half the inlay. */
export function reachMm(s: Surface): number { return s.groutMm / 2 + s.bevelMm + INLAY_W_MM / 2; }

/**
 * True when two surfaces bake the same maps: every key either one has, compared by value (an array
 * entry by entry), so a key added to Surface is compared without a change here. A missing extent
 * (auto) equals only another missing one.
 */
export function sameSurface(a: Surface, b: Surface): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Surface>;
  for (const k of keys) {
    const x: unknown = a[k], y: unknown = b[k];
    const same = Array.isArray(x) && Array.isArray(y) ? x.length === y.length && x.every((v, i) => v === y[i]) : x === y;
    if (!same) return false;
  }
  return true;
}

/** The height channel's display range in mm: down to the deepest cut, the grout floor, the groove or a material's own
 *  relief (`materialMm`, how far below the top its surface reaches). */
export function heightRange(s: Surface, materialMm = 0): [number, number] {
  const d = Math.max(s.groutDepthMm, GROOVE_DEPTH_MM, materialMm);
  return d > 0 ? [-d, 0] : [-1, 0];
}
