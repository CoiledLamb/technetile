// Terrazzo's shaders (terrazzo v1 spec, 2026-12-09): the chip field, drawn once per chip geometry and
// kept, and the terrazzo pass, which shades each sub-sample from it. Its own small programs: they share
// the piece lookup with the marble pass but none of its vein, field or swirl code.

import { EDGE_LIB, NOISE_LIB, PIECE_LIB } from './shaders';

/** The three chip tiers as multiples of the size dial (the biggest tier). From Cleo's scans: size modes about
 *  11 / 6 / 3 mm holding 0.75 / 0.22 / 0.03 of the chip area. */
export const TIERS = [1, 0.55, 0.27] as const;
/** The chip slab: per axis the smallest whole multiple of the extent at least this long (mm). Chips are mm-sized; a
 *  window this size turned and moved per tile doesn't read as repeating. */
const TZ_SLAB_MM = 600;
/** The chip field's texels are at most this many a side. */
export const FIELD_MAX = 2048;
/** Each marble chip slot's swatch: a square of the stone this size (mm), periodic, drawn at SWATCH_PX: big enough to hold a
 *  few main veins (counts are per slab area), fine enough for a chip's grain. */
export const SWATCH_MM = 1200;
export const SWATCH_PX = 2048;

export function tzSlab(extentMm: [number, number]): [number, number] {
  return [0, 1].map(i => Math.max(1, Math.ceil(TZ_SLAB_MM / extentMm[i] - 1e-9)) * extentMm[i]) as [number, number];
}

/** Spread → the chance a big cell keeps its chip (else it splits into middle cells), and a middle cell likewise. At
 *  0.5 the area shares are about the scans' 0.75 / 0.22 / 0.03. */
export function tierKeep(spread: number): [number, number] {
  return [1 - 0.5 * spread, 1 - 0.25 * spread];
}

/** Periodic Voronoi (nearest feature and distance to the cell's border, mm) on the slab, shared by both passes. */
const VORONOI = /* glsl */ `
float u01(uint h) { return float(h >> 8) / 16777216.0; }
vec2 jit(vec2 c, uint s) { uint h = hash3(uint(c.x), uint(c.y), s); return 0.06 + 0.88 * vec2(float(h & 0xffffu), float(h >> 16)) / 65535.0; }
vec2 tierN(vec2 slab, float cellMm) { return max(vec2(1.0), floor(slab / cellMm + 0.5)); }
// x in mm on the slab; n cells per axis. fc: the nearest feature (mm, unwrapped near x); fid: its cell mod n;
// border: x's distance to its cell's border (mm).
void voro(vec2 x, vec2 slab, vec2 n, uint s, out vec2 fc, out vec2 fid, out float border) {
  vec2 cm = slab / n, g = floor(x / cm), mg = g;
  float best = 1e20;
  fc = x;
  for (int j = -uOne; j <= uOne; j++) for (int i = -uOne; i <= uOne; i++) {
    vec2 c = g + vec2(i, j);
    vec2 p = (c + jit(mod(c, n), s)) * cm;
    float d = dot(p - x, p - x);
    if (d < best) { best = d; fc = p; mg = c; }
  }
  float md = 1e20;
  for (int j = -2 * uOne; j <= 2 * uOne; j++) for (int i = -2 * uOne; i <= 2 * uOne; i++) {
    vec2 c = mg + vec2(i, j);
    vec2 p = (c + jit(mod(c, n), s)) * cm, dd = p - fc;
    if (dot(dd, dd) > 1e-6) md = min(md, dot(0.5 * (fc + p) - x, normalize(dd)));
  }
  fid = mod(mg, n);
  border = md;
}
`;

/**
 * The chip field: per texel of a grid over the slab, R the signed distance to the nearest chip edge in mm
 * (+ inside; far negative where a chip was dropped), G the chip's id in 0–1, BA the texel's offset from the
 * chip's centre in mm. Chips come from three tiers of periodic Voronoi cells: a big cell keeps its chip or
 * hands its area to middle cells, which do the same to small ones, so tiers can't overlap and a smaller
 * chip's face against a bigger chip's cell runs parallel to it. Each chip is its cell eroded by half the gap,
 * rounded toward an ellipse by the shape dial, roughened along its edge when sharp, and dropped by its rank
 * against the density (whole chips, never faded).
 */
export const CHIP_FIELD_FRAG = `${NOISE_LIB}
precision highp float;
uniform vec2 uSlab, uFieldN;
uniform float uSize, uSpread, uDensity, uShape, uGap;
${VORONOI}
void main() {
  vec2 x = gl_FragCoord.xy * uSlab / uFieldN;
  float pBig = 1.0 - 0.5 * uSpread, pMid = 1.0 - 0.25 * uSpread;
  vec2 c, id;
  float b;
  // A tier's cells: its chip size plus the gap (at most a third of the chip), so the size dial is the chips' own.
  float g0 = min(uGap, 0.35 * uSize);
  float cell = ${TIERS[0].toFixed(2)} * uSize + g0;
  voro(x, uSlab, tierN(uSlab, cell), uSeed * 3u + 1u, c, id, b);
  uint h = hash3(uint(id.x), uint(id.y), uSeed + 11u);
  float border = b;
  vec2 cc = c;
  if (u01(hash3(h, 5u, 0u)) >= pBig) {
    cell = ${TIERS[1].toFixed(2)} * uSize + min(uGap, ${(0.35 * TIERS[1]).toFixed(3)} * uSize);
    voro(x, uSlab, tierN(uSlab, cell), uSeed * 3u + 2u, c, id, b);
    h = hash3(uint(id.x), uint(id.y), h);
    border = min(border, b); cc = c;
    if (u01(hash3(h, 5u, 0u)) >= pMid) {
      cell = ${TIERS[2].toFixed(2)} * uSize + min(uGap, ${(0.35 * TIERS[2]).toFixed(3)} * uSize);
      voro(x, uSlab, tierN(uSlab, cell), uSeed * 3u + 3u, c, id, b);
      h = hash3(uint(id.x), uint(id.y), h);
      border = min(border, b); cc = c;
    }
  }
  // Shard: the cell's border distance, its edge broken a little, cut to a band across a random direction so
  // chips come out long (the scans' median aspect is about 1.7); pebble: an ellipse round the feature point.
  float a = 6.2831853 * u01(hash3(h, 17u, 0u)), asp = 1.2 + 0.8 * u01(hash3(h, 19u, 0u));
  vec2 rel = x - cc, e = mat2(cos(a), sin(a), -sin(a), cos(a)) * rel;
  float ds = min(border, 0.62 * cell / asp + 0.1 * cell - abs(e.y)) + (pnoise(x, uSlab, 0.3 * cell, h) - 0.5) * 0.1 * cell * (1.0 - uShape);
  float dp = 0.42 * cell - length(vec2(e.x, e.y * asp));
  float d = mix(ds, min(ds, dp), uShape) - 0.5 * min(uGap, 0.35 * cell);
  if (u01(hash3(h, 13u, 0u)) >= uDensity) d = -50.0;
  pc_fragColor = vec4(clamp(d, -50.0, 50.0), float(h >> 21) / 2048.0, rel);
}
`;

/**
 * The terrazzo pass. Per sub-sample, as the marble pass: the piece weight from the base pass's grout and
 * inlay, the piece instance, then the point in that instance's window on the chip slab (per tile) or on the
 * extent (poured). Inside a chip: its slot (slot 0 when broken in place; shuffled by share toward scatter 1),
 * then a flat colour with a little grain, or a crop of the slot's swatch, turned and moved by the scatter (at 0
 * the crop is the point itself, so veins run on across the cracks). In the binder: its colour under soft cloud and
 * sand grain, chip dust and air holes. Out: (Σ w·rgb, Σ w·roughness) / n, linear; compiled with RELIEF instead
 * (Σ w·height offset in mm, 0, 0, 0) / n: chips stand proud, holes sink.
 */
export const TERRAZZO_FRAG = `${EDGE_LIB}${NOISE_LIB}${PIECE_LIB}
uniform vec2 uSlab, uSlab1;          // the chip slab, and the extent (poured, wrapping pieces)
uniform sampler2D uChipF, uChipF1;   // their chip fields
uniform vec2 uChipN, uChipN1;        // texels a side
uniform int uPoured, uDebug;
uniform int uChipCount;
uniform float uChipCum[4];           // cumulative shares, the last 1
uniform vec3 uChipCol[4];            // linear colour, or a swatch slot's tint
uniform int uChipSw[4];              // 1: the slot reads its swatch
uniform sampler2D uSw0, uSw1, uSw2, uSw3;
uniform vec2 uSwMm[4];
uniform float uSwLod[4];
uniform float uScatter, uDust, uSize, uGap;
uniform vec3 uBinderCol;
uniform float uBCloud, uBGrain, uHoles, uRoughChip, uRoughBinder, uRelief, uVariation;
// Air holes: one chance per 6 mm cell, so holes 1 is about 4000 per m² (the scans: 600–2300), radius 0.3–0.6 mm.
const float HOLE_CELL = 6.0, HOLE_P = 0.144, HOLE_R = 0.6;
${VORONOI}
vec4 chipTexel(ivec2 t, bool w) { return w ? texelFetch(uChipF1, t, 0) : texelFetch(uChipF, t, 0); }
// (signed distance mm, id, offset from the chip centre mm) at q on the slab: the distance bilinear, the rest nearest.
void chipAt(vec2 q, bool w, out float d, out float id, out vec2 rel) {
  vec2 slab = w ? uSlab1 : uSlab, n = w ? uChipN1 : uChipN;
  vec2 f = q / slab * n - 0.5, i0 = floor(f), fr = f - i0;
  ivec2 a = ivec2(mod(i0, n)), b = ivec2(mod(i0 + 1.0, n));
  float d00 = chipTexel(a, w).r, d10 = chipTexel(ivec2(b.x, a.y), w).r, d01 = chipTexel(ivec2(a.x, b.y), w).r, d11 = chipTexel(b, w).r;
  d = mix(mix(d00, d10, fr.x), mix(d01, d11, fr.x), fr.y);
  vec2 ni = i0 + step(0.5, fr);
  vec4 t = chipTexel(ivec2(mod(ni, n)), w);
  id = t.g;
  rel = t.ba + q - (ni + 0.5) * slab / n;
}
// One return per function: D3D's compiler warns (X4000) on early returns from a branch chain.
vec3 swatch(int k, vec2 uv, float lod) {
  vec3 c;
  if (k == 0) c = textureLod(uSw0, uv, lod).rgb;
  else if (k == 1) c = textureLod(uSw1, uv, lod).rgb;
  else if (k == 2) c = textureLod(uSw2, uv, lod).rgb;
  else c = textureLod(uSw3, uv, lod).rgb;
  return c;
}
// A slot's mean colour (for dust): the swatch's last mip, or its flat colour.
vec3 slotMean(int k) { return uChipSw[k] == 1 ? swatch(k, vec2(0.5), 20.0) * uChipCol[k] : uChipCol[k]; }
int slotOf(uint h) {
  int s = 0;
  if (u01(hash3(h, 5u, 0u)) < smoothstep(0.5, 1.0, uScatter)) {
    float u = u01(h);
    s = uChipCount - 1;
    for (int k = uChipCount - 2; k >= 0; k--) if (u < uChipCum[k]) s = k;
  }
  return s;
}
vec3 chipColour(int k, uint h, vec2 q, vec2 rel, vec2 slab) {
  vec3 c;
  if (uChipSw[k] == 0) {
    float jit = 1.0 + 0.16 * (u01(hash3(h, 9u, 0u)) - 0.5);
    float gr = 1.0 + 0.08 * (pnoise(q, slab, 0.6, h) - 0.5) + 0.06 * (pnoise(q, slab, 3.0, h + 1u) - 0.5);
    c = jit * gr * vec3(1.0);
  } else {
    float th = uScatter * (2.0 * u01(hash3(h, 1u, 0u)) - 1.0) * PI;
    vec2 o = uScatter * vec2(u01(hash3(h, 2u, 0u)), u01(hash3(h, 3u, 0u))) * uSwMm[k];
    vec2 uv = q - rel + o + mat2(cos(th), sin(th), -sin(th), cos(th)) * rel;
    c = swatch(k, uv / uSwMm[k], uSwLod[k]);
  }
  return c * uChipCol[k];
}
// A spot in a jittered grid of cellMm cells: (distance from its centre / its radius, its hash); radius 0 when the
// cell has none (chance p).
vec2 spot(vec2 q, vec2 slab, float cellMm, float p, float r0, uint s) {
  vec2 n = tierN(slab, cellMm), cm = slab / n, g = floor(q / cm);
  uint h = hash3(uint(mod(g.x, n.x)), uint(mod(g.y, n.y)), s);
  if (u01(h) >= p) return vec2(1e9, 0.0);
  vec2 c = (g + 0.25 + 0.5 * jit(mod(g, n), s + 7u)) * cm;
  float r = r0 * (0.5 + 0.5 * u01(hash3(h, 3u, 0u)));
  return vec2(length(q - c) / r, float(h >> 8));
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  int n = uS * uS;
  float hd = 0.5 * length(uTexel);
  vec4 ii = vec4(-1.0, 0.0, 0.0, 0.0);
  bool fast = false, whole = false;
  vec4 sum = vec4(0.0);
  for (int si = -1; si < n; si++) {
    vec2 p = si < 0 ? (vec2(texel) + 0.5) * uTexel : (vec2(texel) + (vec2(si % uS, si / uS) + 0.5) / float(uS)) * uTexel;
    float wt = 1.0;
    if (si >= 0 && !whole) { vec2 gi = groutInlay(p); wt = 1.0 - gi.x - gi.y * (1.0 - gi.x); if (wt <= 0.0) continue; }
    vec2 pe = mod(p, uExtentMm);
    vec4 jj = si >= 0 && fast ? ii : instanceAt(pe);
    if (si < 0) {
      ii = jj;
      if (uDebug == 1) { pc_fragColor = vec4(ii.w < uGroutHalf ? -1.0 : ii.x, 0.0, 0.0, 1.0); return; }
      fast = ii.w > hd && ii.x >= 0.0;
      whole = fast && ii.w > hd + max(uGroutHalf, uHasInlay == 1 ? INLAY_HALF : 0.0) + uFoot;
      continue;
    }
    if (jj.x < 0.0) continue;
    int ix = int(jj.x + 0.5);
    vec4 pt = texelFetch(uPInst, at(uPPaintOff + ix, uPInstW), 0);
#ifdef RELIEF
    if (pt.w > 0.5) continue;
#else
    if (pt.w > 0.5) { sum += wt * vec4(pt.rgb, uPlainRough); continue; }
#endif
    vec4 inst = texelFetch(uPInst, at(2 * ix, uPInstW), 0);
    vec4 i2 = texelFetch(uPInst, at(2 * ix + 1, uPInstW), 0);
    bool wr = uPoured == 1 || i2.x > 0.5;
    vec2 slab = wr ? uSlab1 : uSlab;
    vec2 q = mod(uPoured == 1 ? pe : windowAt(inst, pe, jj.yz), slab);
    float d, idf;
    vec2 rel;
    chipAt(q, wr, d, idf, rel);
    uint h = hash3(uint(idf * 2048.0 + 0.5), 29u, uSeed);
#ifdef RELIEF
    // Never above the piece's top (0), so the height range stays the surface's: the worn one of chips and binder sinks.
    float hb = -0.35 * max(uRelief, 0.0), hc = -0.35 * max(-uRelief, 0.0);
    float ht = mix(hb, hc, smoothstep(0.0, 0.8, d));
    if (d <= 0.0) {
      vec2 ho = spot(q, slab, HOLE_CELL, HOLE_P * uHoles, HOLE_R, uSeed + 41u);
      if (ho.x < 1.0) ht -= 0.5 * sqrt(1.0 - ho.x * ho.x);
    }
    sum.r += wt * ht;
#else
    vec3 col;
    float rough;
    if (d > 0.0) {
      int k = slotOf(h);
      col = chipColour(k, h, q, rel, slab);
      rough = uRoughChip;
    } else {
      float cl = fbm(q, slab, vec2(80.0), uSeed + 21u, 3, 0.5) - 0.5;
      float gr = pnoise(q, slab, 0.5, uSeed + 23u) - 0.5;
      col = uBinderCol * (1.0 + 0.6 * uBCloud * cl) * (1.0 + 0.4 * uBGrain * gr);
      rough = uRoughBinder;
      vec2 du = spot(q, slab, max(0.6, 0.12 * uSize), 0.7 * uDust, 0.45 * max(0.6, 0.12 * uSize), uSeed + 31u);
      if (du.x < 1.0) col = slotMean(slotOf(uint(du.y))) * (0.9 + 0.2 * fract(du.y * 0.618));
      vec2 ho = spot(q, slab, HOLE_CELL, HOLE_P * uHoles, HOLE_R, uSeed + 41u);
      if (ho.x < 1.0) { col *= 0.45 + 0.3 * ho.x; rough = min(1.0, rough + 0.25); }
    }
    // Per-piece variation, as the marble pass's: lighter or darker, a soft shade across the piece (none when wrapping).
    float shade = 0.0;
    if (!wr) {
      float a = PI * i2.w;
      shade = 0.05 * uVariation * clamp(dot(pe - jj.yz, vec2(cos(a), sin(a))) / 300.0, -1.0, 1.0);
    }
    col *= (1.0 + 0.08 * uVariation * inst.w + shade) * pt.rgb;
    sum += wt * vec4(col, clamp(rough + 0.075 * uVariation * inst.w, 0.0, 1.0));
#endif
  }
  pc_fragColor = sum / float(n);
}
`;

/** Polish → the chips' roughness and the binder's: the scans show the two within ±0.04, a little rougher binder. Honed
 *  (polish 0) is the scans' 0.75. */
export function tzRough(polish: number): [number, number] {
  const chip = 0.75 + (0.05 - 0.75) * polish;
  return [chip, Math.min(1, chip + 0.03)];
}
