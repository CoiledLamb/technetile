// Craft guards (spec §7.1). Thresholds are frozen constants: the variety gate (§7.5) must never be
// met by loosening them.

import type { TorusFace } from './torus';
import type { Vec2 } from './types';

export const SLIVER_MIN_ANGLE_DEG = 15;
export const SLIVER_MIN_WIDTH_MM = 20;

/**
 * A face with an interior corner sharper than 15° or narrower than 20 mm anywhere: its minWidthMm is
 * min(2 × inradius, narrowest neck) (spec §12.6), so a thin bridge between wide parts counts.
 */
export function isSliver(f: TorusFace): boolean {
  return f.minAngleDeg < SLIVER_MIN_ANGLE_DEG || f.minWidthMm < SLIVER_MIN_WIDTH_MM;
}

/** Narrower than 20 mm somewhere: the whole piece is at fault. */
export function isThin(f: TorusFace): boolean {
  return f.minWidthMm < SLIVER_MIN_WIDTH_MM;
}

/** The corners sharper than 15°: only those spots are at fault. */
export function sharpCorners(f: TorusFace): Vec2[] {
  return f.corners.filter(c => c.angleDeg < SLIVER_MIN_ANGLE_DEG).map(c => c.at);
}
