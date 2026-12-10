// OKLab/OKLCH ⇄ sRGB (Ottosson, https://bottosson.github.io/posts/oklab/), gamut fit and the
// dielectric 30–240 clamp (parent spec §5.6). Pure, no DOM.
import type { OKLCH } from './types';

type V3 = [number, number, number];

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function linearSrgbToOklab([r, g, b]: V3): V3 {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}
export function oklabToLinearSrgb([L, a, b]: V3): V3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}
export function oklchToOklab(c: OKLCH): V3 {
  const r = (c.h * Math.PI) / 180;
  return [c.L, c.C * Math.cos(r), c.C * Math.sin(r)];
}
export function oklabToOklch([L, a, b]: V3): OKLCH {
  const C = Math.sqrt(a * a + b * b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h };
}

export function inGamut(c: OKLCH): boolean {
  return oklabToLinearSrgb(oklchToOklab(c)).every(v => v >= -1e-6 && v <= 1 + 1e-6);
}

/** Largest C in [0, c.C] (binary search, 20 iterations) at fixed L and h that passes `ok`. */
function reduceC(c: OKLCH, ok: (c: OKLCH) => boolean): OKLCH {
  if (ok(c)) return c;
  let lo = 0, hi = c.C;
  for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (ok({ ...c, C: mid })) lo = mid; else hi = mid; }
  return { ...c, C: lo };
}

export function fitGamut(c: OKLCH): OKLCH {
  const L = Math.min(1, Math.max(0, c.L));
  return reduceC({ L, C: Math.max(0, c.C), h: c.h }, inGamut);
}

function srgb8Of(c: OKLCH): V3 {
  return oklabToLinearSrgb(oklchToOklab(c)).map(v => Math.round(linearToSrgb(Math.min(1, Math.max(0, v))) * 255)) as V3;
}
const LO = 30, HI = 240;
const inPbr = (c: OKLCH) => inGamut(c) && srgb8Of(c).every(v => v >= LO && v <= HI);

/** Gamut fit, then the PBR clamp: reduce C, then move L toward 0.5 by the least that fits. */
export function toSrgb8(c: OKLCH): { oklch: OKLCH; srgb8: V3; movedL: boolean } {
  let f = fitGamut(c);
  if (!inPbr(f)) {
    const reduced = reduceC(f, inPbr);
    if (inPbr(reduced)) f = reduced;
    else {
      // grey at this L still fails: move L toward 0.5 (binary search on the move), keeping C as large as fits
      const grey = { ...f, C: 0 };
      let lo = 0, hi = 1; // fraction of the way from f.L to 0.5
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2;
        if (inPbr({ ...grey, L: f.L + (0.5 - f.L) * mid })) hi = mid; else lo = mid;
      }
      const L = f.L + (0.5 - f.L) * hi;
      f = reduceC({ ...f, L }, inPbr);
    }
  }
  return { oklch: f, srgb8: srgb8Of(f), movedL: Math.abs(f.L - Math.min(1, Math.max(0, c.L))) > 1e-4 || Math.abs(f.L - c.L) > 1e-4 };
}

export function deltaE(a: OKLCH, b: OKLCH): number {
  const p = oklchToOklab(a), q = oklchToOklab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
