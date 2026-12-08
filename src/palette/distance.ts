// Palette distance for rerolls and sameness checks (spec §5.10, §8.3). Pure.
import { deltaE } from './colour';
import type { OKLCH } from './types';

/** Sort each palette by L and pair in order (shorter length wins); mean ΔE_OK. Slot ids don't matter. */
export function paletteDistance(a: Record<string, OKLCH>, b: Record<string, OKLCH>): number {
  const sa = Object.values(a).sort((x, y) => x.L - y.L || x.h - y.h), sb = Object.values(b).sort((x, y) => x.L - y.L || x.h - y.h);
  const n = Math.min(sa.length, sb.length);
  if (!n) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) s += deltaE(sa[i], sb[i]);
  return s / n;
}

/** Starting value, scaled down for small palettes, which have less room to differ (spec §8.3). */
export function rerollFloor(slotCount: number): number {
  return 0.06 * Math.min(1, 0.5 + slotCount / 8);
}
