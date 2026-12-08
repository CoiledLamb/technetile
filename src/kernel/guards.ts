// Craft guards (spec §7.1). Thresholds are frozen constants: the variety gate (§7.5) must never be
// met by loosening them.

import type { TorusFace } from './torus';

export const SLIVER_MIN_WIDTH_MM = 20;

/**
 * A face narrower than 20 mm anywhere: its minWidthMm is min(2 × inradius, narrowest neck) (spec
 * §12.6), so a thin bridge between wide parts counts. Sharp corners are not slivers (amended
 * 2026-12-08): the baker draws every mip level from the exact geometry with area coverage, so a tip
 * fades into its joint instead of shimmering; chipping at sharp tips is a brittle material's
 * concern (plan 4), not the pattern's.
 */
export function isSliver(f: TorusFace): boolean {
  return f.minWidthMm < SLIVER_MIN_WIDTH_MM;
}
