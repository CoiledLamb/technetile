// What the 3D floor's maps are baked from, besides the build: the surface, the material and the paint. Pure, no DOM.

import { sameMaterial, type Material } from './material';
import { samePaint, type Paint } from './paint';
import type { Recipe } from './recipe';
import { sameSurface, type Surface } from './surface';

export interface Look { surface: Surface; material: Material | null; paint: Paint | null }

export const lookOf = (r: Recipe): Look => ({ surface: r.surface, material: r.material ?? null, paint: r.paint ?? null });

/** True when two looks bake the same maps. */
export function sameLook(a: Look, b: Look): boolean {
  return sameSurface(a.surface, b.surface) && sameMaterial(a.material, b.material) && samePaint(a.paint, b.paint);
}
