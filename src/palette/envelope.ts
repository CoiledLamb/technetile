// Hue-conditioned "mineral envelope" (Gemini review, 2026-12-08). OKLCH treats every hue alike, but
// glaze colourants don't: manganese purples fire dark and brownish, so light, loud purples and pinks
// read as plastic; yellows darkened without a hue shift read as olive mud; and any light colour above
// C ≈ 0.14 reads as neon rather than glaze. A method, not sampled colour (spec §1). Pure.
import type { OKLCH } from './types';

const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const mod360 = (h: number) => ((h % 360) + 360) % 360;
const near = (h: number, c: number, half: number, feather: number) => { const d = Math.min(Math.abs(mod360(h) - c), 360 - Math.abs(mod360(h) - c)); return 1 - smooth(half, half + feather, d); };

export function mineralEnvelope(c: OKLCH): OKLCH {
  let { L, C, h } = c;
  const h0 = h;
  // purple / magenta (≈295–345°): quiet above L 0.42
  const pw = near(h, 320, 25, 10) * smooth(0.42, 0.46, L);
  if (pw > 0) C = Math.min(C, C + (0.04 - C) * pw);
  // pink (light red, ≈340–30°): capped above L 0.65
  const pk = near(h, 5, 25, 10) * smooth(0.65, 0.7, L);
  if (pk > 0) C = Math.min(C, C + (0.06 - C) * pk);
  // dark yellow (≈75–115°) below L 0.55: shift toward umber (≥ 55°) and soften
  const yw = near(h, 95, 20, 10) * (1 - smooth(0.45, 0.55, L));
  if (yw > 0) { h = mod360(h - 30 * yw); if (h < 55 && h0 >= 55) h = 55; C *= 1 - 0.15 * yw; }
  // no neon at light values
  if (L > 0.65) C = Math.min(C, 0.14);
  return C === c.C && h === h0 ? c : { L, C, h };
}
