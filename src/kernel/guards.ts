// Craft guards (spec §7.1). Thresholds are frozen constants: the variety gate (§7.5) must never be
// met by loosening them.

import type { TorusFace } from './torus';

export const SLIVER_MIN_ANGLE_DEG = 15;
export const SLIVER_MIN_WIDTH_MM = 20;

/** A face with an interior corner sharper than 15° or narrower than 20 mm (2 × inradius). */
export function isSliver(f: TorusFace): boolean {
  return f.minAngleDeg < SLIVER_MIN_ANGLE_DEG || f.minWidthMm < SLIVER_MIN_WIDTH_MM;
}
