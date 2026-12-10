// The stone tint, GLSL and CPU halves (the GLSL OKLab conversions are swirl.ts's OKLAB_LIB). A stone tint moves a
// stone from its preset's base colour to a slot's colour in OKLab: lightness scaled by their ratio, and a/b shifted by their difference times the pixel's own lightness (so blacks stay black and a white
// vein takes the new hue without blowing out, as an RGB ratio did).

import { linearColour } from '../editor/material';

/** stoneTintLab (needs swirl.ts's OKLAB_LIB before it). t = (lightness ratio, Δa / base L, Δb / base L); (1, 0, 0)
 *  leaves c as it is. Linear in OKLab, so homogeneous of degree 1 in a positive scale of c. */
export const STONE_TINT_LIB = /* glsl */ `
vec3 stoneTintLab(vec3 c, vec3 t) {
  vec3 lab = linToOklab(c);
  lab.yz += t.yz * lab.x;
  lab.x *= t.x;
  return oklabToLin(lab);
}
`;

/** Linear sRGB → OKLab. */
export function linToOklab([r, g, b]: [number, number, number]): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** The identity stone tint. */
export const NO_TINT: [number, number, number] = [1, 0, 0];

/** The stone tint from a stone's base colour to a slot's colour ('#rrggbb' each), for stoneTintLab. */
export function stoneTint(slot: string, base: string): [number, number, number] {
  const s = linToOklab(linearColour(slot)), b = linToOklab(linearColour(base));
  const L = Math.max(b[0], 0.05);
  return [Math.min(3, Math.max(0.1, s[0] / L)), (s[1] - b[1]) / L, (s[2] - b[2]) / L];
}
