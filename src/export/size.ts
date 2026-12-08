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
