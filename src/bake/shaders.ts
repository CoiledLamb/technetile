// GLSL for the map baker. Every pass draws one fullscreen quad into one level of a target; a
// fragment's gl_FragCoord is its texel centre, row 0 at mm y 0. Units are mm throughout.

import { AO_RADIUS_MM, GROOVE_DEPTH_MM, GROOVE_W_MM, INLAY_W_MM } from '../editor/surface';

const f = (x: number): string => (Number.isInteger(x) ? `${x}.0` : `${x}`);

export const QUAD_VERT = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Bevel profiles, as the shader's uProfile. */
export const PROFILE = { square: 0, chamfer: 1, round: 2, pillow: 3, cove: 4, ogee: 5, step: 6 } as const;

/**
 * The base pass. Each texel averages uS × uS sub-samples; each sub-sample box-filters every nearby
 * edge's cross-section over its footprint along d, then combines them: the lowest height, the most
 * grout, the most inlay. Out: R mean height (mm), G grout weight, B inlay weight (grout wins).
 */
export const BASE_FRAG = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp isampler2D;

uniform sampler2D uEdges;   // RGBA32F, two texels per edge copy
uniform isampler2D uStarts; // R32I, nx*ny+1
uniform isampler2D uItems;  // R32I
uniform int uEdgesW, uStartsW, uItemsW;
uniform ivec2 uGrid;
uniform vec2 uRect;         // the texture period, mm
uniform vec2 uTexel;        // this level's texel, mm
uniform int uS;
uniform float uFoot;        // a sub-sample's footprint along d, mm

uniform float uGroutHalf, uDepth, uBevel;
uniform int uProfile;
uniform float uTc;          // the bevel run over which the profile is clamped to the grout floor

const float PI = 3.141592653589793;
const float GROOVE_HALF = ${f(GROOVE_W_MM / 2)};
const float GROOVE_DEPTH = ${f(GROOVE_DEPTH_MM)};
const float INLAY_HALF = ${f(INLAY_W_MM / 2)};

ivec2 at(int i, int w) { return ivec2(i % w, i / w); }

float distSeg(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  float l2 = dot(ab, ab);
  float t = l2 > 0.0 ? clamp(dot(p - a, ab) / l2, 0.0, 1.0) : 0.0;
  return length(p - (a + t * ab));
}

// Arcs are canonical CCW, t0 < t1 <= t0 + 2π.
float distArc(vec2 p, vec2 c, float r, float t0, float t1) {
  vec2 q = p - c;
  float u = mod(atan(q.y, q.x) - t0, 2.0 * PI);
  if (u <= t1 - t0) return abs(length(q) - r);
  return min(length(p - (c + r * vec2(cos(t0), sin(t0)))), length(p - (c + r * vec2(cos(t1), sin(t1)))));
}

// ∫_a^b sqrt(r² - u²) du for 0 <= a <= b <= r, with d = b - a passed exactly. The antiderivative
// (u·s(u) + r²·asin(u/r))/2 differenced at a and b would subtract two values near r²·π/4 and lose
// float32 precision in proportion to r²/d, so both terms are rewritten as differences in closed form:
// b·s_b - a·s_a = d·(a + b)·(r² - a² - b²)/(b·s_b + a·s_a), and asin(b/r) - asin(a/r) as one atan.
float circleIntegral(float r, float a, float b, float d) {
  float sa = sqrt(max((r - a) * (r + a), 0.0)), sb = sqrt(max((r - b) * (r + b), 0.0));
  float den = b * sb + a * sa;
  float lin = den > 0.0 ? d * (a + b) * ((r - a) * (r + a) - b * b) / den : 0.0;
  float ang = atan(r * r * d * (a + b) / (b * sa + a * sb), a * b + sa * sb);
  return 0.5 * (lin + r * r * ang);
}

// 1 - sin(x)/x for 0 <= x <= π/2, by its series (no cancellation for small x).
float notSinc(float x) {
  float x2 = x * x;
  return x2 * (1.0 / 6.0 - x2 * (1.0 / 120.0 - x2 * (1.0 / 5040.0 - x2 * (1.0 / 362880.0 - x2 / 39916800.0))));
}

// ∫_{t1}^{t2} p for the bevel profile p, 0 <= t1 <= t2 <= r, t from the grout edge into the piece,
// p(r) = 0 at the piece top. Every form stays exact when t2 - t1 is small: a difference of two
// antiderivatives loses the GPU's error divided by the footprint.
float profileIntegral(float t1, float t2) {
  float r = uBevel, dt = t2 - t1;
  if (uProfile == 1) return -dt * (r - 0.5 * (t1 + t2));
  if (uProfile == 2) return -r * dt + circleIntegral(r, r - t2, r - t1, dt); // round, -r + sqrt(r² - (r - t)²)
  if (uProfile == 3) {
    // Pillow, -(r/2)(1 - sin(c·t)): -(r/2)·dt·(1 - sin(c·m)·sin(x)/x), m the midpoint, x = c·dt/2 <= π/4;
    // written as 2·sin²(π/4 - c·m/2) + sin(c·m)·(1 - sin(x)/x) so nothing cancels near the top (sin → 1).
    float c = 0.5 * PI / r, m = 0.5 * (t1 + t2), x = 0.5 * c * dt;
    float k = sin(0.25 * PI - 0.5 * c * m);
    return -0.5 * r * dt * (2.0 * k * k + sin(c * m) * notSinc(x));
  }
  if (uProfile == 4) return -circleIntegral(r, t1, t2, dt); // cove, the concave quarter circle -sqrt(r² - t²)
  if (uProfile == 5) {
    // Ogee, -(r/2)(1 + cos(c·t)), c = π/r: -(r/2)·dt·(1 + cos(c·m)·sin(x)/x), x = c·dt/2 <= π/2.
    // Each half takes the form whose trig term is small there, so the GPU's absolute trig error
    // (about 1e-4 in SwiftShader) is not multiplied by the full depth: near the grout edge
    // -r·dt + (r/2)·dt·(2·sin²(c·m/2) + cos(c·m)·ns), near the top -(r/2)·dt·(2·cos²(c·m/2) - cos(c·m)·ns).
    float c = PI / r, m = 0.5 * (t1 + t2), ns = notSinc(0.5 * c * dt);
    if (c * m < 0.5 * PI) {
      float s = sin(0.5 * c * m);
      return -r * dt + 0.5 * r * dt * (2.0 * s * s + cos(c * m) * ns);
    }
    float k = cos(0.5 * c * m);
    return -0.5 * r * dt * (2.0 * k * k - cos(c * m) * ns);
  }
  if (uProfile == 6) return -0.5 * r * dt; // step: a rebate half the bevel deep
  return 0.0;
}

// ∫_{x1}^{x2} h for the joint's cross-section h(|s|), 0 <= x1 <= x2: the grout floor, the bevel
// where it is clamped to the floor (up to uTc), then the profile. Past the profile every piece has
// zero length, so a footprint wholly outside it integrates to exactly 0.
float jointIntegral(float x1, float x2) {
  float g = uGroutHalf, tc = g + uTc, r = g + uBevel;
  float v = -uDepth * (clamp(x2, 0.0, tc) - clamp(x1, 0.0, tc));
  float t1 = clamp(x1, tc, r) - g, t2 = clamp(x2, tc, r) - g;
  if (t2 > t1) v += profileIntegral(t1, t2);
  return v;
}
// The joint's cross-section averaged over [d - w/2, d + w/2] of the signed offset s.
float jointBox(float d, float w) {
  float a = d - 0.5 * w, b = d + 0.5 * w;
  return (a >= 0.0 ? jointIntegral(a, b) : jointIntegral(0.0, -a) + jointIntegral(0.0, b)) / w;
}

// G(x) = ∫_0^x h for the groove's V and for a strip of half-width hw (as coverage); the box average
// over [d - w/2, d + w/2] of the signed offset is then a difference of the odd extension of G.
float grooveG(float x) {
  float y = min(x, GROOVE_HALF);
  return -GROOVE_DEPTH * (y - 0.5 * y * y / GROOVE_HALF);
}
float grooveBox(float d, float w) {
  float a = d + 0.5 * w, b = d - 0.5 * w;
  return (sign(a) * grooveG(abs(a)) - sign(b) * grooveG(abs(b))) / w;
}
float stripBox(float d, float w, float hw) {
  float a = d + 0.5 * w, b = d - 0.5 * w;
  return (sign(a) * min(abs(a), hw) - sign(b) * min(abs(b), hw)) / w;
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec2 binSize = uRect / vec2(uGrid);
  float n = float(uS * uS);
  float hSum = 0.0, gSum = 0.0, iSum = 0.0;
  for (int sy = 0; sy < uS; sy++) {
    for (int sx = 0; sx < uS; sx++) {
      vec2 p = (vec2(texel) + (vec2(sx, sy) + 0.5) / float(uS)) * uTexel;
      p = mod(p, uRect);
      ivec2 bin = clamp(ivec2(floor(p / binSize)), ivec2(0), uGrid - 1);
      int b = bin.y * uGrid.x + bin.x;
      int q0 = texelFetch(uStarts, at(b, uStartsW), 0).r;
      int q1 = texelFetch(uStarts, at(b + 1, uStartsW), 0).r;
      float h = 0.0, grout = 0.0, inlay = 0.0;
      for (int q = q0; q < q1; q++) {
        int e = texelFetch(uItems, at(q, uItemsW), 0).r;
        vec4 e0 = texelFetch(uEdges, at(2 * e, uEdgesW), 0);
        vec4 e1 = texelFetch(uEdges, at(2 * e + 1, uEdgesW), 0);
        float d = e0.x < 0.5 ? distSeg(p, e0.zw, e1.xy) : distArc(p, e0.zw, e1.x, e1.y, e1.z);
        int role = int(e0.y + 0.5);
        if (role == 0) {
          h = min(h, jointBox(d, uFoot));
          grout = max(grout, stripBox(d, uFoot, uGroutHalf));
        } else if (role == 1) {
          inlay = max(inlay, stripBox(d, uFoot, INLAY_HALF));
        } else {
          h = min(h, grooveBox(d, uFoot));
        }
      }
      hSum += h;
      gSum += grout;
      iSum += inlay * (1.0 - grout);
    }
  }
  pc_fragColor = vec4(hSum / n, gSum / n, iSum / n, 1.0);
}
`;

const FETCH = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uBase;
vec4 base() { return texelFetch(uBase, ivec2(gl_FragCoord.xy), 0); }
`;

export const HEIGHT_FRAG = `${FETCH}
void main() { pc_fragColor = vec4(base().r, 0.0, 0.0, 1.0); }`;

/** Albedo (linear RGB) and surface (G roughness, B metal) from the base pass's material weights. */
export const ALBEDO_FRAG = `${FETCH}
uniform vec3 uPiece, uGrout, uInlay;
void main() {
  vec4 b = base();
  pc_fragColor = vec4((1.0 - b.g - b.b) * uPiece + b.g * uGrout + b.b * uInlay, 1.0);
}`;

export const SURFACE_FRAG = `${FETCH}
uniform vec2 uPiece, uGrout, uInlay; // roughness, metal
void main() {
  vec4 b = base();
  vec2 rm = (1.0 - b.g - b.b) * uPiece + b.g * uGrout + b.b * uInlay;
  pc_fragColor = vec4(0.0, rm, 1.0);
}`;

/**
 * Reads one level of the height map: texel fetches that wrap at the level's edge, and the slope by
 * central differences in mm. Indices stay non-negative before `%`, which GLSL leaves undefined otherwise.
 */
const HEIGHT_LEVEL = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uHeight;
uniform int uLevel;
uniform ivec2 uSize;        // this level's size, texels
uniform vec2 uTexel;        // this level's texel, mm

float heightAt(ivec2 t) { return texelFetch(uHeight, t, uLevel).r; }

// (∂h/∂x, ∂h/∂y), mm per mm, at texel t of the level.
vec2 slope(ivec2 t) {
  ivec2 n = uSize;
  float l = heightAt(ivec2((t.x + n.x - 1) % n.x, t.y)), r = heightAt(ivec2((t.x + 1) % n.x, t.y));
  float d = heightAt(ivec2(t.x, (t.y + n.y - 1) % n.y)), u = heightAt(ivec2(t.x, (t.y + 1) % n.y));
  return vec2(r - l, u - d) / (2.0 * uTexel);
}
`;

/** The normal, OpenGL Y+, as 0.5·n + 0.5. */
export const NORMAL_FRAG = `${HEIGHT_LEVEL}
void main() {
  vec2 g = slope(ivec2(gl_FragCoord.xy));
  pc_fragColor = vec4(0.5 * normalize(vec3(-g, 1.0)) + 0.5, 1.0);
}`;

/**
 * Ambient occlusion from the height field, in R. In each of AO_DIRS directions, samples out to
 * AO_RADIUS mm (spaced quadratically, denser near the texel) find the horizon: the steepest rise
 * above the tangent plane, as an angle Δ. A cosine-weighted hemisphere whose rim is raised by Δ in
 * a direction sees cos²Δ of the sky there; AO is the mean over the directions. Heights between
 * texel centres are bilinear, so the samples sit at the same mm at every resolution.
 */
export const AO_FRAG = `${HEIGHT_LEVEL}
uniform vec2 uExtent;       // the texture, mm
const int AO_DIRS = 8, AO_STEPS = 8;
const float AO_RADIUS = ${f(AO_RADIUS_MM)};
const float PI = 3.141592653589793;

float heightAtMm(vec2 p) {
  vec2 u = mod(p, uExtent) / uTexel - 0.5;
  vec2 i0 = floor(u), w = u - i0;
  ivec2 a = (ivec2(i0) + uSize) % uSize, b = (a + 1) % uSize;
  return mix(mix(heightAt(a), heightAt(ivec2(b.x, a.y)), w.x), mix(heightAt(ivec2(a.x, b.y)), heightAt(b), w.x), w.y);
}

void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  float h0 = heightAt(t);
  vec2 g = slope(t);
  // Nothing rises above the piece top at 0, so a level texel there sees the whole sky.
  if (h0 >= 0.0 && g == vec2(0.0)) { pc_fragColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
  vec2 p = (vec2(t) + 0.5) * uTexel;
  float sky = 0.0;
  for (int i = 0; i < AO_DIRS; i++) {
    float a = (float(i) + 0.5) * 2.0 * PI / float(AO_DIRS);
    vec2 dir = vec2(cos(a), sin(a));
    float tangent = dot(g, dir), rise = tangent;
    for (int s = 1; s <= AO_STEPS; s++) {
      float q = float(s) / float(AO_STEPS), r = AO_RADIUS * q * q;
      rise = max(rise, (heightAtMm(p + r * dir) - h0) / r);
    }
    float c = cos(min(atan(rise) - atan(tangent), 0.5 * PI)); // past the normal, this side is all hidden
    sky += c * c;
  }
  pc_fragColor = vec4(sky / float(AO_DIRS), 0.0, 0.0, 1.0);
}`;

/** One level of a map, copied to an RGBA float target for readback. */
export const READ_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uMap;
uniform int uLevel;
void main() { pc_fragColor = texelFetch(uMap, ivec2(gl_FragCoord.xy), uLevel); }`;
