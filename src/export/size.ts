// Export sizes: the long side is the chosen resolution, the short side follows the texture's exact
// aspect, rounded to a multiple of 4 (the preview's rule). Pure.

export const RESOLUTIONS = [512, 1024, 2048, 4096] as const;
export type Resolution = typeof RESOLUTIONS[number];
export const DEFAULT_RESOLUTION: Resolution = 2048;

export function exportSize(extentMm: [number, number], long: number): [number, number] {
  const [w, h] = extentMm;
  const short = (l: number, s: number): number => Math.max(4, Math.round(long * s / l / 4) * 4);
  return w >= h ? [long, short(w, h)] : [short(h, w), long];
}

/** How far the pixel aspect strays from the texture's real aspect, as a fraction (0.002 = 0.2%). */
export function aspectError(extentMm: [number, number], size: [number, number]): number {
  return Math.abs((size[0] / size[1]) / (extentMm[0] / extentMm[1]) - 1);
}

/** Pixels per metre along the long side. */
export function pxPerMetre(extentMm: [number, number], size: [number, number]): number {
  return Math.round(Math.max(...size) / (Math.max(...extentMm) / 1000));
}

/**
 * Whole repeat counts K × L (1–16 each) that make the texture square to within 1%, so engines that want
 * square or power-of-two textures get one with the stretch stated, never silently (parent spec §6.5).
 * Of the fits, the one whose span is nearest the current extent's (ties: less stretch, then fewer repeats). null: no fit within 1%, or the
 * texture is already square.
 */
export function squareFit(rect: { wMm: number; hMm: number }, extent: [number, number]): { extent: [number, number]; stretch: number } | null {
  if (Math.abs(rect.wMm * extent[0] / (rect.hMm * extent[1]) - 1) < 1e-9) return null;
  const span = Math.max(rect.wMm * extent[0], rect.hMm * extent[1]);
  let best: { extent: [number, number]; stretch: number; d: number } | null = null;
  for (let k = 1; k <= 16; k++) for (let l = 1; l <= 16; l++) {
    const stretch = Math.abs(rect.wMm * k / (rect.hMm * l) - 1);
    if (stretch > 0.01) continue;
    const d = Math.abs(Math.log(Math.max(rect.wMm * k, rect.hMm * l) / span));
    // ties: less stretch, then the smaller texture (it holds more texels per mm at the same resolution)
    const tie = best !== null && Math.abs(d - best.d) <= 1e-12;
    if (!best || d < best.d - 1e-12 || (tie && (stretch < best.stretch - 1e-12 || (Math.abs(stretch - best.stretch) <= 1e-12 && k * l < best.extent[0] * best.extent[1])))) best = { extent: [k, l], stretch, d };
  }
  return best && { extent: best.extent, stretch: best.stretch };
}
