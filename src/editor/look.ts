// What the 3D floor's maps are baked from, besides the build: the surface and the material. Pure, no DOM.

import { sameMaterial, type Material } from './material';
import type { Recipe } from './recipe';
import { sameSurface, type Surface } from './surface';

export interface Look { surface: Surface; material: Material | null }

export const lookOf = (r: Recipe): Look => ({ surface: r.surface, material: r.material ?? null });

/** True when two looks bake the same maps. */
export function sameLook(a: Look, b: Look): boolean {
  return sameSurface(a.surface, b.surface) && sameMaterial(a.material, b.material);
}
