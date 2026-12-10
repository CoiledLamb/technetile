// Palette distance for rerolls and sameness checks (spec §5.10, §8.3). Pure.
import { deltaE } from './colour';
import type { OKLCH, RuleSet } from './types';

/** Sort each palette by L and pair in order (shorter length wins); mean ΔE_OK. Slot ids don't matter. */
export function paletteDistance(a: Record<string, OKLCH>, b: Record<string, OKLCH>): number {
  const sa = Object.values(a).sort((x, y) => x.L - y.L || x.h - y.h), sb = Object.values(b).sort((x, y) => x.L - y.L || x.h - y.h);
  const n = Math.min(sa.length, sb.length);
  if (!n) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) s += deltaE(sa[i], sb[i]);
  return s / n;
}

/**
 * Starting value, scaled down for small palettes, for rule-sets confined to part of the hue wheel
 * (`hues.range`) or pulled into pigment wells (`hues.wells`), and for low-chroma rule-sets: all of these have less room to differ (spec §8.3).
 */
export function rerollFloor(slotCount: number, rule?: RuleSet): number {
  const span = rule?.hues.range ? (rule.hues.range[1] >= rule.hues.range[0] ? rule.hues.range[1] - rule.hues.range[0] : rule.hues.range[1] + 360 - rule.hues.range[0]) : 360;
  // Pigment wells (hues.wells) pull centres into a few basins on purpose, so rolls land nearer each other.
  const hueRoom = Math.max(0.4, Math.min(1, span / 360) * (1 - 0.2 * (rule?.hues.wells ?? 0)));
  const chromaRoom = rule ? Math.max(0.4, Math.min(1, rule.chroma.body.strict[1] / 0.12)) : 1;
  return 0.06 * Math.min(1, 0.5 + slotCount / 8) * Math.min(hueRoom, chromaRoom);
}
