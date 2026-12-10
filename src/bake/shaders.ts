// GLSL for the map baker. Every pass draws one fullscreen quad into one level of a target; a
// fragment's gl_FragCoord is its texel centre, row 0 at mm y 0. Units are mm throughout.

import { OKLAB_LIB, SWIRL_GRADE } from './swirl';
import { STONE_TINT_LIB } from './oklab';
import { AO_RADIUS_MM, GROOVE_DEPTH_MM, GROOVE_W_MM, INLAY_W_MM } from '../editor/surface';

/** The marble's vein box filter is at most this wide (mm); a coarser texel averages more sub-samples instead. */
export const VEIN_FOOT_CAP_MM = 4;
/** Texels with a half-diagonal up to this (mm) gather their nearby veins once; the vein bins reach this much further. */
export const VEIN_FAST_MM = 8;
/** Extra roughness along mineral veins and cracks so they break up mirror polish on honed/polished stone. */
export const VEIN_ROUGH = 0.06;

const f = (x: number): string => (Number.isInteger(x) ? `${x}.0` : `${x}`);

export const QUAD_VERT = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Bevel profiles, as the shader's uProfile. */
export const PROFILE = { square: 0, chamfer: 1, round: 2, pillow: 3, cove: 4, ogee: 5, step: 6 } as const;

/**
 * Shared edge-bin declarations and distance / strip-box helpers used by both the base pass and
 * marble passes. Bevel profile integrals stay in BASE_FRAG so marble shaders don't compile them.
 */
export const EDGE_DIST_LIB = /* glsl */ `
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

uniform float uGroutHalf;

const float PI = 3.141592653589793;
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
  float ang = dot(q, q) > 0.0 ? atan(q.y, q.x) : 0.0;
  float u = mod(ang - t0, 2.0 * PI);
  if (u <= t1 - t0) return abs(length(q) - r);
  return min(length(p - (c + r * vec2(cos(t0), sin(t0)))), length(p - (c + r * vec2(cos(t1), sin(t1)))));
}

float stripBox(float d, float w, float hw) {
  float a = d + 0.5 * w, b = d - 0.5 * w;
  return (sign(a) * min(abs(a), hw) - sign(b) * min(abs(b), hw)) / w;
}
`;

/**
 * The base pass. Each texel averages uS × uS sub-samples; each sub-sample box-filters every nearby
 * edge's cross-section over its footprint along d, then combines them: the lowest height, the most
 * grout, the most inlay. Out: R mean height (mm), G grout weight, B inlay weight (grout wins).
 */
export const BASE_FRAG = `${EDGE_DIST_LIB}
uniform float uDepth, uBevel;
uniform int uProfile;
uniform float uTc;          // the bevel run over which the profile is clamped to the grout floor

const float GROOVE_HALF = ${f(GROOVE_W_MM / 2)};
const float GROOVE_DEPTH = ${f(GROOVE_DEPTH_MM)};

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

// G(x) = ∫_0^x h for the groove's V; the box average over [d - w/2, d + w/2] of the signed offset
// is then a difference of the odd extension of G.
float grooveG(float x) {
  float y = min(x, GROOVE_HALF);
  return -GROOVE_DEPTH * (y - 0.5 * y * y / GROOVE_HALF);
}
float grooveBox(float d, float w) {
  float a = d + 0.5 * w, b = d - 0.5 * w;
  return (sign(a) * grooveG(abs(a)) - sign(b) * grooveG(abs(b))) / w;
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

/**
 * Periodic value noise on a slab, using integer modulo wrapping so negative offsets (e.g. near a
 * periodic seam) never produce float mod == n or negative float-to-uint UB.
 */
export const PNOISE_LIB = /* glsl */ `
uniform uint uSeed;

uint hash3(uint x, uint y, uint z) {
  uint h = x * 0x8da6b343u ^ y * 0xd8163841u ^ z * 0xcb1ab31fu;
  h ^= h >> 16; h *= 0x7feb352du; h ^= h >> 15; h *= 0x846ca68bu; h ^= h >> 16;
  return h;
}
float lattice(ivec2 i, uint s) { return float(hash3(uint(i.x), uint(i.y), s) >> 8) / 16777216.0; }

// Value noise in 0–1 with cells of about cellMm, a whole number of them across the slab.
float pnoise(vec2 q, vec2 slab, vec2 cellMm, uint s) {
  ivec2 ni = max(ivec2(1), ivec2(floor(slab / cellMm + 0.5)));
  vec2 x = q / slab * vec2(ni);
  vec2 fl = floor(x), f = x - fl;
  f = f * f * (3.0 - 2.0 * f);
  ivec2 i = ivec2(fl);
  ivec2 a = ((i % ni) + ni) % ni;
  ivec2 b = (a + 1) % ni;
  return mix(mix(lattice(a, s), lattice(ivec2(b.x, a.y), s), f.x), mix(lattice(ivec2(a.x, b.y), s), lattice(b, s), f.x), f.y);
}
float pnoise(vec2 q, vec2 slab, float cellMm, uint s) { return pnoise(q, slab, vec2(cellMm), s); }
`;

/**
 * Higher-order periodic field noise (octaves, warp, Worley cell borders) used only by FIELD_WASH_FRAG.
 * uOne is always 1: loop bounds read from a uniform stay loops, where D3D's compiler would unroll
 * constant bounds and take seconds over it.
 */
export const FIELD_NOISE_LIB = `${PNOISE_LIB}
uniform int uOne;

// Octaves of pnoise, each half the cell of the last, in 0–1.
float fbm(vec2 q, vec2 slab, vec2 cell, uint s, int oct, float gain) {
  float a = 1.0, sum = 0.0, norm = 0.0;
  for (int o = 0; o < oct * uOne; o++) { sum += a * pnoise(q, slab, cell, s + uint(o) * 31u); norm += a; a *= gain; cell *= 0.5; }
  return sum / norm;
}
// A smooth offset in −0.5–0.5 per axis, to warp a field with.
vec2 warp(vec2 q, vec2 slab, vec2 cell, uint s) { return vec2(fbm(q, slab, cell, s, 2, 0.5), fbm(q, slab, cell, s + 101u, 2, 0.5)) - 0.5; }

// Worley F2 − F1 in mm, periodic on the slab: small along the borders between cells.
float cellGap(vec2 q, vec2 slab, float cellMm, uint sd) {
  ivec2 ni = max(ivec2(1), ivec2(floor(slab / cellMm + 0.5)));
  vec2 n = vec2(ni), x = q / slab * n, fl = floor(x), f = x - fl, mm = slab / n;
  ivec2 i = ivec2(fl);
  float f1 = 1e9, f2 = 1e9;
  for (int dy = -uOne; dy <= uOne; dy++) for (int dx = -uOne; dx <= uOne; dx++) {
    ivec2 c = (((i + ivec2(dx, dy)) % ni) + ni) % ni;
    uint h = hash3(uint(c.x), uint(c.y), sd);
    vec2 jit = 0.1 + 0.8 * vec2(float(h & 0xffffu), float(h >> 16)) / 65535.0;
    float dist = length((vec2(dx, dy) + jit - f) * mm);
    if (dist < f1) { f2 = f1; f1 = dist; } else if (dist < f2) f2 = dist;
  }
  return f2 - f1;
}
`;

/**
 * Shared physical-piece lookup and grout/inlay weighting harness for stone surface passes (marble and terrazzo;
 * needs OKLAB_LIB before it).
 * Piece edges, sides, and instance records are packed into one RGBA32F texture (uPData) at offsets
 * uPSidesOff and uPInstOff to stay well under D3D11's 16-sampler ceiling.
 */
export const PIECE_LIB = /* glsl */ `
uniform vec2 uExtentMm;
uniform sampler2D uPData;   // packed RGBA32F: edges [0..), sides [uPSidesOff..), instances [uPInstOff..)
uniform isampler2D uPIdx;   // the piece grid's starts, then its items from uPItemsOff
uniform int uPDataW, uPSidesOff, uPInstOff, uPIdxW, uPItemsOff, uPCount;
uniform ivec2 uPGrid;
uniform float uFallback, uTie;
uniform int uHasInlay;      // any inlay edge: its strip reaches further than the grout

vec4 pEdge(int i) { return texelFetch(uPData, at(i, uPDataW), 0); }
vec4 pSide(int i) { return texelFetch(uPData, at(uPSidesOff + i, uPDataW), 0); }
vec4 pInst(int i) { return texelFetch(uPData, at(uPInstOff + i, uPDataW), 0); }

// (distance, side score): + on the left. Arcs are CCW; past an arc's end the side is its tangent's there.
vec2 edgeDS(int e, vec2 p) {
  vec4 e0 = pEdge(2 * e), e1 = pEdge(2 * e + 1);
  if (e0.x < 0.5) {
    vec2 a = e0.zw, ab = e1.xy - a;
    float l2 = dot(ab, ab), l = sqrt(l2);
    float t = l2 > 0.0 ? clamp(dot(p - a, ab) / l2, 0.0, 1.0) : 0.0;
    return vec2(length(p - a - t * ab), l > 0.0 ? (ab.x * (p.y - a.y) - ab.y * (p.x - a.x)) / l : 0.0);
  }
  vec2 c = e0.zw, q = p - c;
  float r = e1.x, t0 = e1.y, t1 = e1.z, ql = length(q);
  float ang = dot(q, q) > 0.0 ? atan(q.y, q.x) : 0.0;
  float u = mod(ang - t0, 2.0 * PI);
  if (u <= t1 - t0) return vec2(abs(ql - r), r - ql);
  vec2 va = c + r * vec2(cos(t0), sin(t0)), vb = c + r * vec2(cos(t1), sin(t1));
  float da = length(p - va), db = length(p - vb);
  float t = da <= db ? t0 : t1;
  vec2 v = da <= db ? va : vb;
  return vec2(min(da, db), -sin(t) * (p.y - v.y) - cos(t) * (p.x - v.x));
}

float edgeLen(int e) {
  vec4 e0 = pEdge(2 * e), e1 = pEdge(2 * e + 1);
  return e0.x < 0.5 ? length(e1.xy - e0.zw) : e1.x * (e1.z - e1.y);
}

// Distance from p to the point an arc length L along the edge from its end nearer p (pieces.ts probeDist).
float probeDist(int e, vec2 p, float L) {
  vec4 e0 = pEdge(2 * e), e1 = pEdge(2 * e + 1);
  if (e0.x < 0.5) {
    vec2 a = e0.zw, b = e1.xy, ab = b - a;
    float len = length(ab), t = len > 0.0 ? min(1.0, L / len) : 0.0;
    return length(p - a) <= length(p - b) ? length((p - a) - t * ab) : length((p - b) + t * ab);
  }
  vec2 c = e0.zw;
  float r = e1.x, t0 = e1.y, t1 = e1.z;
  float da = length(p - c - r * vec2(cos(t0), sin(t0))), db = length(p - c - r * vec2(cos(t1), sin(t1)));
  float dt = min(t1 - t0, L / r);
  float t = da <= db ? t0 + dt : t1 - dt;
  return length(p - c - r * vec2(cos(t), sin(t)));
}

// (instance, ref x, ref y, distance to the nearest piece edge): the piece instance at p (mm in [0, extent));
// instance −1 in none.
vec4 instanceAt(vec2 p) {
  if (uPCount == 0) return vec4(uFallback, 0.0, 0.0, 1e30);
  vec2 binSize = uExtentMm / vec2(uPGrid);
  ivec2 bin = clamp(ivec2(floor(p / binSize)), ivec2(0), uPGrid - 1);
  int b = bin.y * uPGrid.x + bin.x;
  int q0 = texelFetch(uPIdx, at(b, uPIdxW), 0).r, q1 = texelFetch(uPIdx, at(b + 1, uPIdxW), 0).r;
  float bd = 1e30, sd = 1e30;
  int be = -1;
  for (int q = q0; q < q1; q++) {
    int e = texelFetch(uPIdx, at(uPItemsOff + q, uPIdxW), 0).r;
    float d = edgeDS(e, p).x;
    if (d < bd) { sd = bd; bd = d; be = e; } else if (d < sd) sd = d;
  }
  if (be < 0) return vec4(-1.0, 0.0, 0.0, 1e30);
  if (sd <= bd + uTie) {
    float L = bd;
    for (int q = q0; q < q1; q++) {
      int e = texelFetch(uPIdx, at(uPItemsOff + q, uPIdxW), 0).r;
      if (edgeDS(e, p).x <= bd + uTie) L = min(L, edgeLen(e));
    }
    float bp = 1e30;
    for (int q = q0; q < q1; q++) {
      int e = texelFetch(uPIdx, at(uPItemsOff + q, uPIdxW), 0).r;
      if (edgeDS(e, p).x > bd + uTie) continue;
      float pd = probeDist(e, p, 0.5 * L);
      if (pd < bp) { bp = pd; be = e; }
    }
  }
  float s = edgeDS(be, p).y;
  return vec4(pSide(2 * be + (s >= 0.0 ? 0 : 1)).xyz, bd);
}

// The base pass's grout and inlay weights at p, mod the texture period.
vec2 groutInlay(vec2 p) {
  vec2 pr = mod(p, uRect);
  ivec2 bin = clamp(ivec2(floor(pr / (uRect / vec2(uGrid)))), ivec2(0), uGrid - 1);
  int b = bin.y * uGrid.x + bin.x;
  int q0 = texelFetch(uStarts, at(b, uStartsW), 0).r;
  int q1 = texelFetch(uStarts, at(b + 1, uStartsW), 0).r;
  float grout = 0.0, inlay = 0.0;
  for (int q = q0; q < q1; q++) {
    int e = texelFetch(uItems, at(q, uItemsW), 0).r;
    vec4 e0 = texelFetch(uEdges, at(2 * e, uEdgesW), 0);
    vec4 e1 = texelFetch(uEdges, at(2 * e + 1, uEdgesW), 0);
    float d = e0.x < 0.5 ? distSeg(pr, e0.zw, e1.xy) : distArc(pr, e0.zw, e1.x, e1.y, e1.z);
    int role = int(e0.y + 0.5);
    if (role == 0) grout = max(grout, stripBox(d, uFoot, uGroutHalf));
    else if (role == 1) inlay = max(inlay, stripBox(d, uFoot, INLAY_HALF));
  }
  return vec2(grout, inlay);
}

// The instance's window: q on its slab (unreduced), given precomputed rot = vec2(cos, sin).
vec2 windowAtRot(vec2 origin, vec2 rot, vec2 pe, vec2 ref) {
  vec2 d = pe - ref;
  return vec2(rot.x * d.x - rot.y * d.y, rot.y * d.x + rot.x * d.y) + origin;
}

// Apply per-piece lightness, cross-piece shade, and OKLab chroma/hue twist to a linear RGB colour.
vec3 applyPieceTone(vec3 rgb, float mul, vec3 t, float variation) {
  rgb *= mul;
  if (variation > 0.0) {
    vec3 lab = linToOklab(rgb);
    float c = cos(0.06 * variation * t.y), s = sin(0.06 * variation * t.y);
    lab.yz = mat2(c, s, -s, c) * lab.yz * (1.0 + 0.15 * variation * t.x);
    rgb = oklabToLin(lab);
  }
  return rgb;
}
`;

const VEIN_LIB = /* glsl */ `
// Both networks share one segment texture (network 1's from uVSegOff1 texels) and one index texture: the
// starts and items of network 0, then of network 1, from the offsets in uVOff (items 0, starts 1, items 1).
uniform sampler2D uVSegs;
uniform isampler2D uVIdx;
uniform int uVSegsW, uVIdxW, uVSegOff1;
uniform ivec3 uVOff;
uniform ivec2 uVGrid, uVGrid1;

const float FOOT_CAP = ${f(VEIN_FOOT_CAP_MM)};  // a vein's box filter is at most this wide; coarse texels average many sub-samples
const float H_FAST = ${f(VEIN_FAST_MM)};        // texels with a half-diagonal up to this gather their veins once
const float VEIN_ROUGH = ${f(VEIN_ROUGH)};      // extra roughness along mineral veins and cracks

// How far a vein of width w reaches: its halo to 1.85 × (w + 0.8), the edge noise, half a capped footprint
// (the baker's veinNear, which packs the bins).
float veinNear(float w) { return 1.85 * (w + 0.8) + 0.75 * (0.6 * w + 0.3) + 0.5 * FOOT_CAP; }
// A main vein's wash: a wide soft shadow, out to 1.85 × (2w + 3) (the baker's veinReach, which packs the bins).
float washR(float w) { return 2.0 * w + 3.0; }
float segReach(float w, float tier) { return tier > 0.5 ? veinNear(w) : max(veinNear(w), 1.85 * washR(w)); }
// The strongest main-vein wash and edge modulation found at q, read and cleared by finishVeins.
float gWash = 0.0, gSwell = 0.0, gTex = 0.0, gSide = 1.0;

int vStart(int b, bool w) { return texelFetch(uVIdx, at((w ? uVOff.y : 0) + b, uVIdxW), 0).r; }
int vItem(int k, bool w) { return texelFetch(uVIdx, at((w ? uVOff.z : uVOff.x) + k, uVIdxW), 0).r; }
vec4 vSeg(int i, bool w) { return texelFetch(uVSegs, at((w ? uVSegOff1 : 0) + i, uVSegsW), 0); }
int vBin(vec2 q, bool w) {
  vec2 slab = w ? uSlab1 : uSlab;
  ivec2 grid = w ? uVGrid1 : uVGrid;
  ivec2 bin = clamp(ivec2(floor(mod(q, slab) / (slab / vec2(grid)))), ivec2(0), grid - 1);
  return bin.y * grid.x + bin.x;
}

// One vein segment's (bold, fine) at q: a crisp core box-filtered over the footprint, a soft halo, the
// distance broken up by fine noise (computed by the caller once a segment is near, in *disp).
void veinSeg(vec2 q, int s, bool w, inout float bold, inout float fine, inout float disp) {
  vec4 s0 = vSeg(2 * s, w), s1 = vSeg(2 * s + 1, w);
  vec2 a = s0.xy, ab = s0.zw - a;
  float l2 = dot(ab, ab);
  float t = l2 > 0.0 ? clamp(dot(q - a, ab) / l2, 0.0, 1.0) : 0.0;
  float d = length(q - a - t * ab);
  float tier = floor(s1.z * 0.5);
  if (d > segReach(max(s1.x, s1.y), tier)) return;
  vec2 slab = w ? uSlab1 : uSlab;
  float vw = mix(s1.x, s1.y, t);
  if (tier < 0.5) {
    float it0 = mix(s1.z, s1.w, t);
    float wr = washR(vw);
    gWash = max(gWash, it0 * smoothstep(1.0, 10.0, vw) * exp(-(d * d) / (wr * wr)));
  }
  if (d > veinNear(max(s1.x, s1.y))) return;
  if (disp > 9.0) {
    disp = (pnoise(q, slab, 2.4, uSeed + 4u) - 0.5) + 0.5 * (pnoise(q, slab, 0.9, uSeed + 5u) - 0.5);
    gSwell = 0.6 * pnoise(q, slab, 30.0, uSeed + 8u) + 0.4 * pnoise(q, slab, 11.0, uSeed + 9u);
    gTex = 0.65 * pnoise(q, slab, vec2(14.0, 5.0), uSeed + 10u) + 0.35 * pnoise(q, slab, 4.0, uSeed + 11u);
  }
  // Branches and hairlines pinch along their run (mains carry their own width profile) and now and then break
  // off, thin ones more often (never wider than vw, so the reach above still holds).
  if (tier > 0.5) vw *= 0.3 + 0.7 * smoothstep(0.2, 0.65, gSwell);
  float it = mix(s1.z - 2.0 * tier, s1.w, t) * smoothstep(tier < 0.5 ? 0.1 : 0.2, tier < 0.5 ? 0.2 : 0.32, gSwell);
  // Fine raggedness capped so wide veins aren't hairy; a slower wobble (part of gTex) bulges and nicks their edges.
  float dd = d + disp * (min(0.6 * vw, 1.2) + 0.3) + (gTex - 0.5) * 0.45 * vw * smoothstep(2.0, 8.0, vw);
  float core = stripBox(dd, min(uFoot, FOOT_CAP), 0.5 * vw);
  // The halo bleeds wider on one side of a vein (which side wanders slowly via uFieldG.a), and tighter on the other.
  vec2 qa = q - a;
  float side = gSide * sign(ab.x * qa.y - ab.y * qa.x);
  float hr = (vw + 0.8) * (side > 0.0 ? 1.4 : 0.55);
  // Contrast 0.5 is the plain strength; up to 1 it doubles a vein's intensity and halo, down to 0 it fades them.
  float gain = 2.0 * gContrast;
  float halo = min(1.0, 0.3 * gain) * exp(-(dd * dd) / (hr * hr));
  // Wide veins read darker than thin ones.
  float v = min(1.0, it * gain * (0.75 + 0.5 * smoothstep(1.5, 16.0, vw))) * (core + (1.0 - core) * halo);
  // Wide veins are cloudy inside, not a flat fill.
  v *= mix(1.0, 0.55 + 0.6 * gTex, core * smoothstep(2.5, 10.0, vw));
  if (tier < 1.5) bold = max(bold, v); else fine = max(fine, v);
}

vec4 finishVeins(vec3 ground, float bold, float fine, float crack) {
  float gain = 2.0 * gContrast;
  if (gWash > 0.0) bold = max(bold, min(1.0, 0.3 * gain * gWash));
  float ck = min(1.0, gain * crack);
  bold = max(bold, ck);
  gWash = 0.0;
  vec3 col = mix(ground, uVeinCol, bold);
  col = mix(col, uFineCol, fine * (1.0 - bold));
  float rough = clamp(uRough + VEIN_ROUGH * max(bold, 0.5 * fine), 0.0, 1.0);
  return vec4(col, rough);
}

const int NEAR = 16;
`;

/**
 * Builds an archetype-specialized marble surface pass sharing the piece-cutout and supersampling harness.
 * - `{ swirl: false, veins: true }`: veined/bold marble (11 samplers, no swirl grade code).
 * - `{ swirl: true, veins: false }`: pure swirl marble (9 samplers, no noise/vein-bin code).
 * - `{ swirl: true, veins: true }`: swirl with overlaid veins (11 samplers, compiled on demand).
 *
 * Paint (roadmap 4b): from texel uPPaintOff of uPData, one texel per instance: (linear rgb, 1) for a
 * plain slot, its flat colour; (tint, 0) for stone, the stone moved toward the slot's colour in OKLab
 * (stoneTintLab, src/bake/oklab.ts; (1, 0, 0) unpainted).
 * Compiled with FLAT (every piece plain, no stone anywhere), the stone code is left out.
 */
export function buildMarbleFrag(opts: { swirl: boolean; veins: boolean }): string {
  const { swirl, veins } = opts;
  const groundBody = swirl
    ? /* glsl */ `
vec3 groundAt(vec2 q, bool w, out vec3 fv) {
  vec2 uv = q / (w ? uSlab1 : uSlab);
  float lod = log2(max(1.0, uFoot / uFieldMm));
  vec4 fg = w ? textureLod(uFieldG1, uv, lod) : textureLod(uFieldG, uv, lod);
  vec4 fv4 = w ? textureLod(uFieldV1, uv, lod) : textureLod(uFieldV, uv, lod);
  ${veins ? 'gSide = fg.a > 0.5 ? 1.0 : -1.0;' : ''}
  float tint = fg.g - 0.5, grain = fg.b - 0.5;
  fv = vec3(0.0);
  vec3 sc = swirlGrade(fv4, tint, gCloud, gContrast, gShift);
  return sc * (1.0 + (0.12 * uGrain + 0.6 * uGrain * uGrain * uGrain) * grain * vec3(0.8, 1.0, 1.35));
}`
    : /* glsl */ `
vec3 groundAt(vec2 q, bool w, out vec3 fv) {
  vec2 uv = q / (w ? uSlab1 : uSlab);
  float lod = log2(max(1.0, uFoot / uFieldMm));
  vec4 fg = w ? textureLod(uFieldG1, uv, lod) : textureLod(uFieldG, uv, lod);
  vec4 fv4 = w ? textureLod(uFieldV1, uv, lod) : textureLod(uFieldV, uv, lod);
  gSide = fg.a > 0.5 ? 1.0 : -1.0;
  float cloud = fg.r - 0.5, tint = fg.g - 0.5, grain = fg.b - 0.5;
  fv = fv4.rgb;
  float luma = dot(uBaseCol, vec3(0.2126, 0.7152, 0.0722));
  vec3 col = (uBaseCol + (uBaseCol - luma) * tint * 0.6 * gCloud) * (1.0 + (0.9 * gCloud + 1.1 * gCloud * gCloud * gCloud) * cloud);
  // Dark specks are warmer than light ones: blue moves most, red least.
  col = mix(col, uFineCol, fv.r * mix(0.35, 1.0, gContrast));
  // A strongly fractured stone has smoke in the fine colour hugging its cracks: the crack field read a few
  // mip levels coarser is that, blurred, for one more fetch.
  if (uFracture > 0.3) {
    float smoke = (w ? textureLod(uFieldV1, uv, lod + 3.5) : textureLod(uFieldV, uv, lod + 3.5)).b;
    col = mix(col, uFineCol, min(1.0, 6.0 * smoke) * 0.75 * smoothstep(0.3, 0.7, uFracture));
  }
  col *= 1.0 + (0.12 * uGrain + 0.6 * uGrain * uGrain * uGrain) * grain * vec3(0.8, 1.0, 1.35);
  return mix(col, uVeinCol, fv.g * gContrast * 0.85);
}`;

  return `${EDGE_DIST_LIB}${veins ? PNOISE_LIB : ''}${OKLAB_LIB}${STONE_TINT_LIB}${swirl ? SWIRL_GRADE : ''}${PIECE_LIB}
// Two slab networks: 0 on the slab, 1 periodic on the extent (for pieces that wrap the texture).
uniform vec2 uSlab, uSlab1;
${veins ? 'uniform vec3 uVeinCol, uFineCol;' : ''}
${!swirl ? 'uniform vec3 uBaseCol;\nuniform float uFracture;' : ''}
uniform float uCloud, uGrain, uContrast, uRough, uVariation;
uniform int uPPaintOff;
uniform float uPlainRough;
vec4 pPaint(int ix) { return texelFetch(uPData, at(uPPaintOff + ix, uPDataW), 0); }
float gCloud = 0.0, gContrast = 0.0, gShift = 0.0;
uniform int uDebug;
// The ground and detail/swirl fields of each network's slab, and the size of their texels in mm.
uniform sampler2D uFieldG, uFieldV, uFieldG1, uFieldV1;
uniform float uFieldMm;
${veins ? VEIN_LIB : ''}
${groundBody}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  int n = uS * uS;
  float hd = 0.5 * length(uTexel);
  ${veins ? 'bool fineT = hd <= H_FAST;' : ''}
  vec4 ii = vec4(-1.0, 0.0, 0.0, 0.0);
  bool fast = false, whole = false;
  vec4 fInst = vec4(0.0);
  vec2 fRot = vec2(1.0, 0.0), fSlab = uSlab;
  vec3 fT = vec3(0.0);
  bool fWr = false;
  float fMul = 1.0, fRoughOff = 0.0;
  vec4 fPt = vec4(1.0, 0.0, 0.0, 0.0);
  ${veins ? 'bool useNear = false;\n  int near[NEAR];\n  int nn = 0;\n  vec2 qc = vec2(0.0), qm = vec2(0.0);' : ''}
  vec4 sum = vec4(0.0);
  // Step −1 inspects the texel centre: hoists per-piece data, trig, variation, and (for veined fine
  // texels) nearby vein segments once when no edge lies within half a texel diagonal.
  for (int si = -1; si < n; si++) {
    vec2 p = si < 0 ? (vec2(texel) + 0.5) * uTexel : (vec2(texel) + (vec2(si % uS, si / uS) + 0.5) / float(uS)) * uTexel;
    float wt = 1.0;
    if (si >= 0 && !whole) { vec2 gi = groutInlay(p); wt = 1.0 - gi.x - gi.y * (1.0 - gi.x); if (wt <= 0.0) continue; }
    vec2 pe = mod(p, uExtentMm);
    vec4 jj = si >= 0 && fast ? ii : instanceAt(pe);
    if (si < 0) {
      ii = jj;
      if (uDebug == 1) {
        pc_fragColor = vec4(ii.w < uGroutHalf ? -1.0 : ii.x, 0.0, 0.0, 1.0);
        return;
      }
      fast = ii.w > hd && ii.x >= 0.0;
      whole = fast && ii.w > hd + max(uGroutHalf, uHasInlay == 1 ? INLAY_HALF : 0.0) + uFoot;
      if (fast) {
        int ix = int(ii.x + 0.5);
        fPt = pPaint(ix);
        if (fPt.w > 0.5) continue; // plain: nothing of the stone to hoist
        fInst = pInst(2 * ix);
        vec4 fInst1 = pInst(2 * ix + 1);
        fWr = fInst1.x > 0.5;
        fSlab = fWr ? uSlab1 : uSlab;
        fT = fInst1.yzw;
        fRot = vec2(cos(fInst.z), sin(fInst.z));
        gContrast = clamp(uContrast * (1.0 + 0.6 * uVariation * fT.x), 0.0, 1.0);
        gCloud = clamp(uCloud * (1.0 + 0.8 * uVariation * fT.y) + 0.15 * uVariation * fT.z, 0.0, 1.0);
        gShift = 0.07 * uVariation * fT.z;
        float fShade = 0.0;
        if (!fWr) {
          float a = 3.14159265 * fT.z;
          fShade = 0.05 * uVariation * clamp(dot(pe - ii.yz, vec2(cos(a), sin(a))) / 300.0, -1.0, 1.0);
        }
        fMul = 1.0 + 0.08 * uVariation * fInst.w + fShade;
        fRoughOff = 0.075 * uVariation * fInst.w;
        ${veins ? `if (fineT) {
          qc = windowAtRot(fInst.xy, fRot, pe, ii.yz);
          qm = mod(qc, fSlab);
          int b = vBin(qm, fWr);
          int k1 = vStart(b + 1, fWr);
          for (int k = vStart(b, fWr); k < k1 && nn <= NEAR; k++) {
            int sg = vItem(k, fWr);
            vec4 s0 = vSeg(2 * sg, fWr), s1 = vSeg(2 * sg + 1, fWr);
            vec2 a = s0.xy, ab = s0.zw - a;
            float l2 = dot(ab, ab);
            float t0 = l2 > 0.0 ? clamp(dot(qm - a, ab) / l2, 0.0, 1.0) : 0.0;
            if (length(qm - a - t0 * ab) > segReach(max(s1.x, s1.y), floor(s1.z * 0.5)) + hd) continue;
            if (nn < NEAR) near[nn] = sg;
            nn++;
          }
          useNear = nn <= NEAR;
        }` : ''}
      }
      continue;
    }
    if (jj.x < 0.0) continue;
    // A plain-painted piece is its slot's flat colour.
    vec4 pt = fast ? fPt : pPaint(int(jj.x + 0.5));
    if (pt.w > 0.5) { sum += wt * vec4(pt.rgb, uPlainRough); continue; }
#ifdef FLAT
    continue;
#else
    vec4 inst;
    vec2 rot, slab;
    vec3 t;
    bool wr;
    if (fast) {
      inst = fInst; rot = fRot; slab = fSlab; t = fT; wr = fWr;
    } else {
      int ix = int(jj.x + 0.5);
      inst = pInst(2 * ix);
      vec4 inst1 = pInst(2 * ix + 1);
      wr = inst1.x > 0.5;
      slab = wr ? uSlab1 : uSlab;
      t = inst1.yzw;
      rot = vec2(cos(inst.z), sin(inst.z));
      gContrast = clamp(uContrast * (1.0 + 0.6 * uVariation * t.x), 0.0, 1.0);
      gCloud = clamp(uCloud * (1.0 + 0.8 * uVariation * t.y) + 0.15 * uVariation * t.z, 0.0, 1.0);
      gShift = 0.07 * uVariation * t.z;
    }
    vec2 qu = windowAtRot(inst.xy, rot, pe, jj.yz);
    vec2 q = ${veins ? 'useNear ? qm + (qu - qc) : mod(qu, slab)' : 'mod(qu, slab)'};
    vec3 fv = vec3(0.0);
    vec3 g = groundAt(q, wr, fv);
    ${veins ? `float bold = 0.0, fine = 0.0, disp = 10.0;
    int b = useNear ? 0 : vBin(q, wr);
    int k0 = useNear ? 0 : vStart(b, wr), k1 = useNear ? nn : vStart(b + 1, wr);
    for (int k = k0; k < k1; k++) veinSeg(q, useNear ? near[k] : vItem(k, wr), wr, bold, fine, disp);
    vec4 m = finishVeins(g, bold, fine, fv.b);` : 'vec4 m = vec4(g, uRough);'}
    if (fast) {
      m.a = clamp(m.a + fRoughOff, 0.0, 1.0);
    } else {
      float shade = 0.0;
      if (!wr) {
        float a = 3.14159265 * t.z;
        shade = 0.05 * uVariation * clamp(dot(pe - jj.yz, vec2(cos(a), sin(a))) / 300.0, -1.0, 1.0);
      }
      m.rgb = applyPieceTone(stoneTintLab(m.rgb, pt.rgb), 1.0 + 0.08 * uVariation * inst.w + shade, t, uVariation);
      m.a = clamp(m.a + 0.075 * uVariation * inst.w, 0.0, 1.0);
    }
    sum += wt * m;
#endif
  }
  vec4 outCol = sum / float(n);
  // applyPieceTone is homogeneous of degree 1 in positive linear scale (piece weight), so applying
  // it once after the sub-sample average is exact wrt grout weights while avoiding 16× OKLab work.
  // A stone slot's OKLab tint is homogeneous of degree 1 in the same way, so it too can go on after the average.
  if (fast && fPt.w < 0.5 && dot(outCol.rgb, vec3(1.0)) > 0.0) outCol.rgb = applyPieceTone(stoneTintLab(outCol.rgb, fPt.rgb), fMul, fT, uVariation);
  pc_fragColor = outCol;
}
`;
}

export const MARBLE_VEINED_FRAG = buildMarbleFrag({ swirl: false, veins: true });
export const MARBLE_SWIRL_FRAG = buildMarbleFrag({ swirl: true, veins: false });
export const MARBLE_SWIRL_VEINED_FRAG = buildMarbleFrag({ swirl: true, veins: true });

/**
 * Ground field for a slab (cached strictly on seed + streak + slab + n):
 * .r cloud, .g tint, .b grain (each 0.5 + value), .a slow 220 mm vein-halo side wobble (0–1).
 */
export const FIELD_GROUND_FRAG = `${PNOISE_LIB}
precision highp float;
uniform vec2 uSlab, uFieldN;
uniform float uStreak;

float safePow(float x, float e) { return x > 0.0 ? pow(x, e) : 0.0; }

void main() {
  vec2 q = gl_FragCoord.xy / uFieldN * uSlab;
  vec2 slab = uSlab;
  vec2 st = vec2(1.0 + 2.0 * uStreak, 1.0);
  float cloud = 0.35 * (pnoise(q, slab, 420.0 * st, uSeed) - 0.5)
              + 0.30 * (pnoise(q, slab, 160.0 * st, uSeed + 1u) - 0.5)
              + 0.20 * (pnoise(q, slab, 55.0 * st, uSeed + 2u) - 0.5)
              + 0.15 * (pnoise(q, slab, 20.0 * st, uSeed + 18u) - 0.5)
              + 0.20 * (pnoise(q, slab, 14.0, uSeed + 19u) - 0.5)
              + 0.18 * (pnoise(q, slab, 6.0, uSeed + 21u) - 0.5);
  float tint = pnoise(q, slab, 300.0, uSeed + 3u) - 0.5;
  // Grain: speckle about 2 mm across (and a softer 6 mm octave), sharpened so it reads as specks, not haze.
  float g1 = pnoise(q, slab, 2.0, uSeed + 6u) - 0.5;
  float g2 = pnoise(q, slab, 6.0, uSeed + 7u) - 0.5;
  float grain = 0.7 * sign(g1) * safePow(2.0 * abs(g1), 0.6) * 0.5 + 0.3 * g2;
  float side = pnoise(q, slab, 220.0, uSeed + 13u);
  pc_fragColor = vec4(cloud + 0.5, tint + 0.5, grain + 0.5, side);
}
`;

/**
 * Wash, breccia-chunk seam, and fracture crack-net field for a slab (cached independently of ground;
 * skipped altogether when wash == 0 && fracture == 0):
 * .r wash patches' strength, .g their seams and streak lines, .b the crack network.
 */
export const FIELD_WASH_FRAG = `${FIELD_NOISE_LIB}
precision highp float;
uniform vec2 uSlab, uFieldN;
uniform float uFracture, uWash, uStreak, uWidthMm, uContrast, uFieldMm;

// Cracks at q, 0–1: open hairlines that wander, mostly along the flow, and a few short dark gashes.
float crackNet(vec2 q, vec2 slab, float cell, float th, float vis, uint s) {
  vec2 sq = vec2(1.0 + 2.0 * uStreak, 1.0);
  vec2 qw = q + 0.55 * cell * warp(q, slab, vec2(1.3 * cell), s);
  float aa = max(0.35, 1.0 * uFieldMm);
  float line = 1.0 - smoothstep(th - aa, th + aa, cellGap(qw / sq, slab / sq, cell, s + 3u));
  float gate = smoothstep(vis, vis + 0.1, pnoise(qw, slab, 0.3 * cell, s + 5u)) * smoothstep(vis - 0.3, vis - 0.1, pnoise(q, slab, 1.5 * cell, s + 9u));
  return line * gate * (0.35 + 0.65 * pnoise(q, slab, 0.2 * cell, s + 7u));
}

// Gashes: a few thin dark lenses along the flow, 8–30 mm long and up to ~2 mm thick, one at most per cell of
// a 70 mm grid, more of the cells holding one as a rises. Each tapers to points at its ends.
float gashAt(vec2 q, vec2 slab, float a) {
  float cell = 70.0;
  ivec2 ni = max(ivec2(1), ivec2(floor(slab / cell + 0.5)));
  vec2 n = vec2(ni), x = q / slab * n, fl = floor(x), f = x - fl, mm = slab / n;
  ivec2 i = ivec2(fl);
  float aa = max(0.35, 1.0 * uFieldMm), best = 0.0;
  for (int dy = -uOne; dy <= uOne; dy++) for (int dx = -uOne; dx <= uOne; dx++) {
    ivec2 c = (((i + ivec2(dx, dy)) % ni) + ni) % ni;
    uint h = hash3(uint(c.x), uint(c.y), uSeed + 46u), h2 = hash3(uint(c.x), uint(c.y), uSeed + 47u);
    if (float(h >> 24) / 255.0 > min(0.9, 8.0 * a * a)) continue;
    vec2 jit = vec2(float(h & 0xfffu), float((h >> 12) & 0xfffu)) / 4095.0;
    float r1 = float(h2 & 0xffu) / 255.0, r2 = float((h2 >> 8) & 0xffu) / 255.0, r3 = float((h2 >> 16) & 0xffu) / 255.0;
    float L = mix(2.5, 12.0, r1 * r1 * r1), T = mix(0.4, 1.6, r2) * (0.5 + 0.5 * r1);
    float ang = (r3 - 0.5) * mix(1.6, 0.5, uStreak);
    vec2 d = (vec2(dx, dy) + jit - f) * mm;
    d += 2.0 * (pnoise(q, slab, 9.0, uSeed + 49u) - 0.5) * vec2(0.0, 1.0);
    vec2 r = vec2(cos(ang) * d.x + sin(ang) * d.y, -sin(ang) * d.x + cos(ang) * d.y);
    float u = r.x / L;
    if (abs(u) > 3.0) continue;
    float uc = abs(u) < 1.0 ? u : (r3 > 0.5 && abs(u) > 1.4 && abs(u) < 2.4 ? (abs(u) - 1.9) / 0.5 : 9.0);
    float rag = 0.55 + 0.9 * pnoise(q, slab, 1.2, uSeed + 45u);
    float half_ = abs(uc) < 1.0 ? T * (1.0 - uc * uc) * rag * (abs(u) < 1.0 ? 1.0 : 0.6) : 0.0;
    float slot = 1.0 - smoothstep(half_ - aa, half_ + aa, abs(r.y));
    float tail = 0.35 * (1.0 - smoothstep(0.1, 0.1 + aa, abs(r.y))) * (1.0 - smoothstep(1.5, 3.0, abs(u)));
    best = max(best, max(half_ > 0.0 ? slot : 0.0, tail));
  }
  return best;
}

// A faint hairline web: contour lines of a warped noise, K of them per unit, drawn at a constant width in
// mm (the contour distance over the gradient) and box-filtered over aa, gated into short wandering strokes.
float hairWeb(vec2 q, vec2 slab, float a) {
  float cell = mix(80.0, 30.0, a), K = 6.0 + 20.0 * a;
  float aa = max(0.35, 1.0 * uFieldMm), hw = 0.18, best = 0.0;
  for (int k = 0; k < 3 * uOne; k++) {
    vec2 aspect = k == 0 ? vec2(2.0 + 1.5 * uStreak, 0.8) : (k == 1 ? vec2(0.8, 1.8) : vec2(0.45));
    uint s = uSeed + 60u + 10u * uint(k);
    vec2 st = cell * aspect;
    vec2 qw = q + 0.5 * cell * warp(q, slab, vec2(1.5 * cell), s);
    float n[3];
    for (int j = 0; j < 3 * uOne; j++) n[j] = fbm(qw + (j == 1 ? vec2(0.4, 0.0) : (j == 2 ? vec2(0.0, 0.4) : vec2(0.0))), slab, st, s + 2u, 3, 0.55);
    float g = max(1e-5, K * length(vec2(n[1] - n[0], n[2] - n[0])) / 0.4);
    float d = abs(fract(n[0] * K + 0.5) - 0.5) / g;
    float cov = max(0.0, min(d + 0.5 * aa, hw) - max(d - 0.5 * aa, -hw)) / aa;
    float gate = smoothstep(0.3, 0.45, pnoise(qw, slab, 0.15 * cell, s + 5u)) * smoothstep(0.1, 0.35, pnoise(q, slab, 0.7 * cell, s + 6u));
    best = max(best, (k == 2 ? 0.7 : 1.0) * cov * gate * (0.4 + 0.6 * pnoise(q, slab, 0.1 * cell, s + 7u)));
  }
  return best;
}

float cracksAt(vec2 q, vec2 slab, float a) {
  float cell = mix(150.0, 20.0, sqrt(a));
  float swell = 0.3 + 1.4 * pnoise(q, slab, 0.35 * cell, uSeed + 14u);
  float thick = 0.3 + 3.0 * a * a * a + 0.8 * uWidthMm * smoothstep(0.25, 0.4, a);
  float split = smoothstep(0.5, 0.65, pnoise(q, slab, 2.5 * cell, uSeed + 15u)) * smoothstep(0.3, 0.6, a);
  float big = 0.0;
  int nets = split > 0.0 ? 2 : 1;
  for (int k = 0; k < nets * uOne; k++) {
    bool sub = k == 1;
    float c = crackNet(q, slab, sub ? 0.45 * cell : cell, sub ? 0.6 * thick * swell : thick * mix(1.0, swell, smoothstep(0.25, 0.5, a)), 0.7 - 1.2 * a, sub ? uSeed + 16u : uSeed + 12u);
    big = max(big, sub ? split * c : c);
  }
  float hw = hairWeb(q, slab, a);
  float web = max(mix(0.5, 1.0, smoothstep(0.35, 0.7, a)) * big, 0.26 * (1.0 - 0.6 * smoothstep(0.4, 0.8, a)) * hw);
  return max(web, gashAt(q, slab, a));
}

void main() {
  vec2 q = gl_FragCoord.xy / uFieldN * uSlab;
  vec2 slab = uSlab;
  float p = 0.0, seamAll = 0.0, crack = 0.0;
  if (uWash > 0.0) {
    vec2 cp = vec2(1.0 + 5.0 * uStreak, 1.0) * (14.0 + 7.0 * uWidthMm);
    vec2 qw = q + 0.9 * cp.y * warp(q, slab, cp, uSeed + 20u);
    float f = fbm(qw, slab, cp, uSeed + 22u, 5, 0.62);
    float thr = mix(0.66, 0.4, uWash) + 0.16 * (pnoise(q, slab, 4.0 * cp, uSeed + 23u) - 0.5);
    float soft = mix(0.2, 0.05, uContrast);
    float aa = max(0.3, 0.5 * uFieldMm);
    float blot = smoothstep(thr - 0.5 * soft, thr + soft, f);
    float zone = smoothstep(thr - 0.12, thr + 0.08, f);
    float shade = 0.6 * fbm(qw, slab, vec2(0.55, mix(0.4, 0.1, uStreak)) * cp, uSeed + 24u, 4, 0.7) + 0.4 * fbm(qw, slab, vec2(0.25) * cp, uSeed + 25u, 3, 0.6);
    shade = clamp(0.35 + 1.6 * (shade - 0.5) + 0.5, 0.15, 1.0);
    float k = clamp(2.5 * uFracture, 0.0, 1.0);
    vec2 sq = vec2(1.0 + 3.0 * uStreak, 1.0);
    float C = 1.0 * cp.y;
    vec2 qc = qw + 0.3 * C * warp(qw, slab, vec2(1.5 * C), uSeed + 36u);
    float m = smoothstep(0.4, 0.6, pnoise(q, slab, 2.5 * C, uSeed + 54u));
    float vary = 0.3 + 1.4 * pnoise(qc, slab, 1.2 * C, uSeed + 40u);
    float gg[3];
    for (int j = 0; j < 3 * uOne; j++) gg[j] = cellGap(qc / sq, slab / sq, (j == 0 ? 1.0 : (j == 1 ? 0.45 : 0.25)) * C, uSeed + (j == 0 ? 38u : (j == 1 ? 39u : 50u)));
    float g1 = gg[0], g2 = gg[1];
    float bw1 = C * 0.5 * zone * zone * uWash * vary, bw2 = 0.45 * bw1;
    float band = mix(1.0 - smoothstep(bw1 - aa, bw1 + aa, g1), 1.0 - smoothstep(bw2 - aa, bw2 + aa, g2), m);
    float eg = mix(abs(g1 - bw1), abs(g2 - bw2), m);
    float edge = (1.0 - smoothstep(0.6 * aa, 2.0 * aa + 0.3, eg)) * smoothstep(0.25, 0.4, pnoise(qc, slab, 0.5 * C, uSeed + 42u));
    float chip = 1.0 - smoothstep(0.08 * C - aa, 0.08 * C + aa, gg[2]);
    float pc = band * max(0.0, 1.0 - 0.8 * (1.0 - chip) * zone * smoothstep(0.55, 0.7, pnoise(qc, slab, 0.4 * C, uSeed + 52u)));
    p = mix(blot, max(pc, 0.6 * blot * zone), k) * shade;
    float e = abs(f - thr) / (0.006 + 0.004 * soft / 0.12);
    float seam = (1.0 - smoothstep(0.6, 1.4, e)) * smoothstep(0.25, 0.55, pnoise(qw, slab, 0.6 * cp, uSeed + 26u));
    seamAll = mix(0.7 * seam, edge * smoothstep(0.05, 0.4, zone), k);
  }
  if (uFracture > 0.0) crack = cracksAt(q, slab, clamp(uFracture * (0.75 + 0.25 * pnoise(q, slab, 400.0, uSeed + 17u)), 0.0, 1.0));
  pc_fragColor = vec4(p, seamAll, crack, 1.0);
}
`;

const FETCH = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uBase;
vec4 base() { return texelFetch(uBase, ivec2(gl_FragCoord.xy), 0); }
`;

export const HEIGHT_FRAG = `${FETCH}
#ifdef RELIEF
uniform sampler2D uRelief; // terrazzo: each texel's height offset on the pieces (mm, already weighted by them)
#endif
void main() {
#ifdef RELIEF
  pc_fragColor = vec4(base().r + texelFetch(uRelief, ivec2(gl_FragCoord.xy), 0).r, 0.0, 0.0, 1.0);
#else
  pc_fragColor = vec4(base().r, 0.0, 0.0, 1.0);
#endif
}`;

/** Albedo (linear RGB) and surface (G roughness, B metal) from the base pass's material weights. */
export const ALBEDO_FRAG = `${FETCH}
uniform vec3 uPiece, uGrout, uInlay;
#ifdef MARBLE
uniform sampler2D uMarble;
uniform int uDebug;
#endif
void main() {
  vec4 b = base();
#ifdef MARBLE
  vec4 m = texelFetch(uMarble, ivec2(gl_FragCoord.xy), 0);
  if (uDebug == 1) { pc_fragColor = vec4(m.r, 0.0, 0.0, 1.0); return; }
  pc_fragColor = vec4(m.rgb + b.g * uGrout + b.b * uInlay, 1.0);
#else
  pc_fragColor = vec4((1.0 - b.g - b.b) * uPiece + b.g * uGrout + b.b * uInlay, 1.0);
#endif
}`;

export const SURFACE_FRAG = `${FETCH}
uniform vec2 uPiece, uGrout, uInlay; // roughness, metal
#ifdef MARBLE
uniform sampler2D uMarble;
#endif
void main() {
  vec4 b = base();
#ifdef MARBLE
  vec2 rm = vec2(texelFetch(uMarble, ivec2(gl_FragCoord.xy), 0).a, 0.0) + b.g * uGrout + b.b * uInlay; // marble is not metal
#else
  vec2 rm = (1.0 - b.g - b.b) * uPiece + b.g * uGrout + b.b * uInlay;
#endif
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

/**
 * Exact area-weighted box downsample of a marble mip level from the level above. Reduces to an exact
 * 2×2 mean when uSrcSize == 2 * uDstSize, and covers the full [0, uSrcSize] footprint (2–3 texels per
 * axis) when uSrcSize is odd so marble stays aligned with BASE_FRAG's joints across every mip level.
 */
export const MARBLE_DOWN_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uSrc;
uniform vec2 uSrcSize, uDstSize;
void main() {
  ivec2 dst = ivec2(gl_FragCoord.xy);
  vec2 lo = vec2(dst) * uSrcSize / uDstSize;
  vec2 hi = vec2(dst + 1) * uSrcSize / uDstSize;
  ivec2 i0 = ivec2(floor(lo));
  ivec2 i1 = min(ivec2(uSrcSize) - 1, ivec2(ceil(hi)) - 1);
  vec4 sum = vec4(0.0);
  float wSum = 0.0;
  for (int iy = i0.y; iy <= i1.y; iy++) {
    float wy = max(0.0, min(hi.y, float(iy + 1)) - max(lo.y, float(iy)));
    for (int ix = i0.x; ix <= i1.x; ix++) {
      float wx = max(0.0, min(hi.x, float(ix + 1)) - max(lo.x, float(ix)));
      float w = wx * wy;
      sum += w * texelFetch(uSrc, ivec2(ix, iy), 0);
      wSum += w;
    }
  }
  pc_fragColor = wSum > 0.0 ? sum / wSum : vec4(0.0);
}`;

/** One level of a map, copied to an RGBA float target for readback. */
export const READ_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uMap;
uniform int uLevel;
void main() { pc_fragColor = texelFetch(uMap, ivec2(gl_FragCoord.xy), uLevel); }`;
