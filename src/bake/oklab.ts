// OKLab, shared: the GLSL conversions (the swirl grade, per-piece variation, the stone tint) and the stone tint's
// CPU half. A stone tint moves a stone from its preset's base colour to a slot's colour in OKLab: lightness scaled by
// their ratio, and a/b shifted by their difference times the pixel's own lightness (so blacks stay black and a white
// vein takes the new hue without blowing out, as an RGB ratio did).

import { linearColour } from '../editor/material';

export const OKLAB_LIB = /* glsl */ `
vec3 linToOklab(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  vec3 r = pow(max(vec3(l, m, s), 0.0), vec3(1.0 / 3.0));
  return vec3(0.2104542553 * r.x + 0.7936177850 * r.y - 0.0040720468 * r.z,
              1.9779984951 * r.x - 2.4285922050 * r.y + 0.4505937099 * r.z,
              0.0259040371 * r.x + 0.7827717662 * r.y - 0.8086757660 * r.z);
}
vec3 oklabToLin(vec3 lab) {
  float l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  float l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return max(vec3(0.0), vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s));
}
// t = (lightness ratio, Δa / base L, Δb / base L); (1, 0, 0) leaves c as it is.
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
