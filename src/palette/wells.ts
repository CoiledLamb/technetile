// Pigment wells (research §1.1–1.2): before overglaze enamels, tile colour came from a handful of
// colourants that survived the kiln: cobalt (blue), copper (turquoise to green), antimony (yellow),
// iron (red to brown) and manganese (purple-brown, the least used). A well is the approximate OKLCH
// hue region each colourant's name describes. These are hue *regions* derived from the colourant
// list, not colours sampled from any image or tile. Pulling family centres toward them keeps
// generated palettes in the hue territory real glazes occupied, without fixing any colour.
import { circDist, mod360 } from './hues';

export interface Well { name: string; hue: number; weight: number }

export const PIGMENT_WELLS: readonly Well[] = [
  { name: 'cobalt blue', hue: 262, weight: 1 },
  { name: 'copper turquoise', hue: 200, weight: 1 },
  { name: 'copper green', hue: 150, weight: 0.8 },
  { name: 'antimony yellow', hue: 95, weight: 1 },
  { name: 'iron red-brown', hue: 40, weight: 1 },
  { name: 'manganese purple', hue: 330, weight: 0.35 },
];
const JITTER = 15;
const MIN_APART = 20;

/**
 * Pull centres[fixed…] toward their nearest well (distance ÷ weight) by `strength` (0–1), with ± 15° × strength jitter
 * around the well. The first `fixed` centres (locked hues) never move. A pull that would put a centre
 * within 20° of another is tried against the next-nearest wells, and skipped if none fits.
 */
export function pullToWells(centres: number[], fixed: number, strength: number, rng: () => number): number[] {
  const s = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0));
  if (s === 0) return [...centres];
  const out = [...centres];
  for (let i = fixed; i < out.length; i++) {
    const h = out[i], jitter = (rng() * 2 - 1) * JITTER;
    // weighted nearness: a rarer colourant has a narrower basin, so fewer hues fall into it
    const byNear = [...PIGMENT_WELLS].sort((a, b) => circDist(a.hue, h) / a.weight - circDist(b.hue, h) / b.weight);
    for (const w of byNear) {
      let d = mod360(w.hue + jitter - h); if (d > 180) d -= 360;
      const cand = mod360(h + d * s);
      if (out.every((o, j) => j === i || circDist(o, cand) >= MIN_APART)) { out[i] = cand; break; }
    }
  }
  return out;
}
