// Terrazzo's shaders (terrazzo v1 spec, 2026-12-09): the chip field, drawn once per chip geometry and
// kept, and the terrazzo pass, which shades each sub-sample from it. Its own small programs: they share
// the piece lookup with the marble pass but none of its vein, field or swirl code.

import { STONE_TINT_LIB } from './oklab';
import { EDGE_DIST_LIB, FIELD_NOISE_LIB, PIECE_LIB } from './shaders';
import { OKLAB_LIB } from './swirl';

/** The three chip tiers as multiples of the size dial (the biggest tier). From Cleo's scans: size modes about
 *  11 / 6 / 3 mm holding 0.75 / 0.22 / 0.03 of the chip area. */
export const TIERS = [1, 0.55, 0.27] as const;
/** The chip slab: per axis the smallest whole multiple of the extent at least this long (mm). Chips are mm-sized; a
 *  window this size turned and moved per tile doesn't read as repeating. */
const TZ_SLAB_MM = 600;
/** The chip field's texels are at most this many a side. */
export const FIELD_MAX = 2048;
/** Each marble chip slot's swatch: the stone over the bake's chip domain, periodic, at most SWATCH_PX a side and texels
 *  no finer than SWATCH_MIN_MM. */
export const SWATCH_MIN_MM = 0.6;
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
// The same, its spread around the cell's middle scaled by a (1: 0.06–0.94; less is a more even grid).
vec2 jitA(vec2 c, uint s, float a) { return 0.5 + a * (jit(c, s) - 0.5); }
vec2 tierN(vec2 slab, float cellMm) { return max(vec2(1.0), floor(slab / cellMm + 0.5)); }
// y's signed distance (mm, + inside) to the border of the cell whose site fc sits in grid cell mg: its distance to
// each bisector with the sites around, so a point outside the cell comes out negative.
float cellDist(vec2 y, vec2 fc, vec2 mg, vec2 cm, vec2 n, uint s, float a) {
  float md = 1e20;
  for (int j = -2 * uOne; j <= 2 * uOne; j++) for (int i = -2 * uOne; i <= 2 * uOne; i++) {
    vec2 c = mg + vec2(i, j);
    vec2 p = (c + jitA(mod(c, n), s, a)) * cm, dd = p - fc;
    if (dot(dd, dd) > 1e-6) md = min(md, dot(0.5 * (fc + p) - y, normalize(dd)));
  }
  return md;
}
// x in mm on the slab; n cells per axis. fc: the nearest feature (mm, unwrapped near x); mg: its grid cell (unwrapped,
// the id is mod(mg, n)); border: x's distance to its cell's border (mm). The nearest site is searched 5×5: with
// jitter 0.06–0.94 one ring can miss it, which showed as straight clips.
void voro(vec2 x, vec2 slab, vec2 n, uint s, float a, out vec2 fc, out vec2 mg, out float border) {
  vec2 cm = slab / n, g = floor(x / cm);
  float best = 1e20;
  fc = x; mg = g;
  for (int j = -2 * uOne; j <= 2 * uOne; j++) for (int i = -2 * uOne; i <= 2 * uOne; i++) {
    vec2 c = g + vec2(i, j);
    vec2 p = (c + jitA(mod(c, n), s, a)) * cm;
    float d = dot(p - x, p - x);
    if (d < best) { best = d; fc = p; mg = c; }
  }
  border = cellDist(x, fc, mg, cm, n, s, a);
}
`;

/**
 * The chip field: per texel of a grid over the slab, R the signed distance to the nearest chip edge in mm
 * (+ inside; a dropped chip reads as binder), G the chip's id in 0–1, BA the texel's offset from the
 * chip's centre in mm. Chips come from three tiers of periodic Voronoi cells: a big cell keeps its chip or
 * hands its area to middle cells, which do the same to small ones, so tiers can't overlap and a smaller
 * chip's face against a bigger chip's cell runs parallel to it. Each chip is its cell eroded by half the gap,
 * rounded toward an ellipse by the shape dial, roughened along its edge when sharp, and dropped by its rank
 * against the density (whole chips, never faded).
 */
export const CHIP_FIELD_FRAG = `${FIELD_NOISE_LIB}
precision highp float;
uniform vec2 uSlab, uFieldN;
uniform float uSize, uSpread, uDensity, uShape, uGap;
${VORONOI}
void main() {
  vec2 x = gl_FragCoord.xy * uSlab / uFieldN;
  float keep[2] = float[2](1.0 - 0.5 * uSpread, 1.0 - 0.25 * uSpread);
  float tiers[3] = float[3](${TIERS.map(t => t.toFixed(2)).join(', ')});
  vec2 fcs[3], mgs[3], ns[3];
  uint ss[3];
  float border = 1e20, cell = 1.0;
  uint h = uSeed + 11u;
  int used = 0;
  bool go = true;
  // Pebbles pack from a more even grid: their sites sit nearer their cells' middles, so the pebbles come out bigger.
  float ja = 1.0 - 0.5 * uShape;
  // A tier's cells: its chip size plus the gap (at most a third of the chip), so the size dial is the chips' own.
  for (int t = 0; t < 3; t++) {
    if (go) {
      cell = tiers[t] * uSize + min(uGap, 0.35 * tiers[t] * uSize);
      ns[t] = tierN(uSlab, cell); ss[t] = uSeed * 3u + uint(t + 1);
      float b;
      voro(x, uSlab, ns[t], ss[t], ja, fcs[t], mgs[t], b);
      vec2 id = mod(mgs[t], ns[t]);
      h = hash3(uint(id.x), uint(id.y), h);
      border = min(border, b);
      used = t;
      go = t < 2 && u01(hash3(h, 5u, 0u)) >= keep[min(t, 1)];
    }
  }
  vec2 cc = fcs[used];
  float g = 0.5 * min(uGap, 0.35 * cell);
  // The band cut and the broken edge fade out as the gap closes: at gap 0 the chips are their cells, packed tight.
  float gk = clamp(uGap / 1.5, 0.0, 1.0);
  // Shard: the cell's border distance, its edge broken a little (fine, under 0.4 mm), cut to a band across a random
  // direction so chips come out long (the scans' median aspect is about 1.7).
  float a = 6.2831853 * u01(hash3(h, 17u, 0u)), asp = 1.2 + 0.8 * u01(hash3(h, 19u, 0u));
  vec2 rel = x - cc, e = mat2(cos(a), sin(a), -sin(a), cos(a)) * rel;
  // (A cut is whole or none: the chance of each grows with the gap and toward shard. Mixing a cut toward "none"
  // would only move it off the chip.)
  float fk = gk * (1.0 - uShape);
  float ds = u01(hash3(h, 41u, 0u)) < fk ? min(border, 0.62 * cell / asp + 0.1 * cell - abs(e.y)) : border;
  // Fracture: 1–3 straight cuts across the chip, each a random direction at 0.12–0.42 of a cell from the site, so
  // shards get acute corners, wedges and long straight sides instead of the cell's blunt 110–130° ones.
  if (fk > 0.0) {
    int cuts = 1 + int(hash3(h, 31u, 0u) % 3u);
    for (int c = 0; c < 3; c++) if (c < cuts) {
      uint hc = hash3(h, 37u, uint(c));
      float an = 6.2831853 * u01(hc);
      float off = (0.12 + 0.3 * u01(hash3(hc, 1u, 0u))) * cell;
      if (u01(hash3(hc, 2u, 0u)) < fk) ds = min(ds, off - dot(rel, vec2(cos(an), sin(an))));
    }
  }
  ds += (pnoise(x, uSlab, min(0.15 * cell, 2.0), h) - 0.5) * 2.0 * min(0.04 * cell, 0.4) * fk;
  // The site's distance to the border of every tier's cell it sits in: about the chip's inner radius.
  float bc = 1e20;
  for (int t = 0; t < 3; t++) if (t <= used) bc = min(bc, cellDist(cc, fcs[t], mgs[t], uSlab / ns[t], ns[t], ss[t], ja));
  float d = ds;
  if (uShape > 0.1) {
    // Pebble: the chip cut by an ellipse round its site, shrinking with the shape dial from past the cell's corners
    // (corners rounded) to about the largest that fits inside every tier's cell the site sits in (a whole pebble, at
    // most flattened a little against a wall). The cut of two convex shapes is convex: never a crescent.
    float ap = mix(asp, 1.0 + 0.5 * (asp - 1.0), uShape);
    float r = mix(1.2 * cell, clamp(bc, 0.0, 0.45 * cell) + 0.12 * cell, (uShape - 0.1) / 0.9);
    d = min(ds, r - length(vec2(e.x, e.y * ap)));
  }
  // Each chip eroded by its own share of the gap (0.45–2.1 × half the gap, mean 1): chips float at uneven spacing,
  // as the scans' wide spread of gaps; still none at gap 0.
  float ue = u01(hash3(h, 29u, 0u));
  float ge = g * (0.45 + 1.65 * ue * ue);
  d -= ge;
  // A sliver (a cell cut thin by its parents, or a site outside its cell) would read as a crumb in the binder: dropped.
  bool sliver = bc - ge < 0.08 * cell * gk;
  // A dropped chip: binder, its distance about the one to the chips around, so the bilinear read can't bite them.
  if (sliver || u01(hash3(h, 13u, 0u)) >= uDensity) d = -(max(border, 0.0) + g);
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
export const TERRAZZO_FRAG = `${EDGE_DIST_LIB}${FIELD_NOISE_LIB}${OKLAB_LIB}${STONE_TINT_LIB}${PIECE_LIB}
uniform int uPPaintOff;              // paint: one texel per instance, as the marble pass's
uniform float uPlainRough;
vec4 pPaint(int ix) { return texelFetch(uPData, at(uPPaintOff + ix, uPDataW), 0); }
uniform vec2 uSlab, uSlab1;          // the chip slab, and the extent (poured, wrapping pieces)
uniform sampler2D uChipF, uChipF1;   // their chip fields
uniform vec2 uChipN, uChipN1;        // texels a side
uniform int uPoured, uDebug;
uniform int uChipCount;
uniform float uChipCum[4];           // cumulative shares, the last 1
uniform vec3 uChipCol[4];            // linear colour, or a swatch slot's stone tint (stoneTintLab)
uniform int uChipSw[4];              // 1: the slot reads its swatch
uniform sampler2D uSw0, uSw1, uSw2, uSw3;
uniform vec2 uSwMm[4];
uniform float uSwLod[4];
uniform float uScatter, uDust, uSize, uGap;
uniform vec3 uBinderCol;
uniform float uBCloud, uBGrain, uHoles, uRoughChip, uRoughBinder, uRelief, uVariation;
// Air holes: one chance per 6 mm cell, so holes 1 is about 4000 per m² (the scans: 600–2300), radius 0.3–0.6 mm.
const float HOLE_CELL = 6.0, HOLE_P = 0.144, HOLE_R = 0.6, DUST_CELL = 1.2, DUST_R = 0.5;
${VORONOI}
vec4 chipTexel(ivec2 t, bool w) { return w ? texelFetch(uChipF1, t, 0) : texelFetch(uChipF, t, 0); }
// (signed distance mm, id, offset from the chip centre mm) at q on the slab: the distance bilinear, the id and offset
// from the one of the four texels deepest inside its chip, so an edge sample never takes a neighbour's id.
void chipAt(vec2 q, bool w, out float d, out float id, out vec2 rel) {
  vec2 slab = w ? uSlab1 : uSlab, n = w ? uChipN1 : uChipN;
  vec2 f = q / slab * n - 0.5, i0 = floor(f), fr = f - i0;
  vec4 t00 = chipTexel(ivec2(mod(i0, n)), w), t10 = chipTexel(ivec2(mod(i0 + vec2(1.0, 0.0), n)), w);
  vec4 t01 = chipTexel(ivec2(mod(i0 + vec2(0.0, 1.0), n)), w), t11 = chipTexel(ivec2(mod(i0 + 1.0, n)), w);
  d = mix(mix(t00.r, t10.r, fr.x), mix(t01.r, t11.r, fr.x), fr.y);
  vec4 t = t00;
  vec2 o = vec2(0.0);
  if (t10.r > t.r) { t = t10; o = vec2(1.0, 0.0); }
  if (t01.r > t.r) { t = t01; o = vec2(0.0, 1.0); }
  if (t11.r > t.r) { t = t11; o = vec2(1.0); }
  id = t.g;
  rel = t.ba + q - (i0 + o + 0.5) * slab / n;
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
vec3 slotMean(int k) { return uChipSw[k] == 1 ? stoneTintLab(swatch(k, vec2(0.5), 20.0), uChipCol[k]) : uChipCol[k]; }
// The nearest spot of a jittered grid of cellMm cells, each holding one with chance p, radius r0·(0.5–1), whole
// (it may cross its cell's walls): (distance from its centre / its radius, its hash); x 1e9 when none is near.
vec2 spot(vec2 q, vec2 slab, float cellMm, float p, float r0, uint s) {
  vec2 n = tierN(slab, cellMm), cm = slab / n, g = floor(q / cm);
  vec2 best = vec2(1e9, 0.0);
  for (int j = -uOne; j <= uOne; j++) for (int i = -uOne; i <= uOne; i++) {
    vec2 c = g + vec2(i, j), cw = mod(c, n);
    uint h = hash3(uint(cw.x), uint(cw.y), s);
    float r = r0 * (0.5 + 0.5 * u01(hash3(h, 3u, 0u)));
    float t = length(q - (c + jit(cw, s + 7u)) * cm) / r;
    if (u01(h) < p && t < best.x) best = vec2(t, float(h >> 8));
  }
  return best;
}
// A chip's slot, by share, at any scatter.
int slotOf(uint h, float bias) {
  float u = clamp(u01(h) + bias, 0.0, 0.999);
  int s = uChipCount - 1;
  for (int k = uChipCount - 2; k >= 0; k--) if (u < uChipCum[k]) s = k;
  return s;
}
vec3 chipColour(int k, uint h, vec2 q, vec2 rel, vec2 slab, bool wr1) {
  vec3 c;
  if (uChipSw[k] == 0) {
    float jit = 1.0 + 0.16 * (u01(hash3(h, 9u, 0u)) - 0.5);
    float gr = 1.0 + 0.08 * (pnoise(q, slab, 0.6, h) - 0.5) + 0.06 * (pnoise(q, slab, 3.0, h + 1u) - 0.5);
    // Mineral speckle: sparse sub-mm flecks, darker or lighter, so a flat chip isn't a flat fill.
    vec2 sp = spot(q, slab, 0.8, 0.35, 0.22, h + 3u);
    float fl = sp.x < 1.0 ? 1.0 + 0.5 * (fract(sp.y * 0.618) - 0.6) : 1.0;
    c = jit * gr * fl * vec3(1.0);
  } else {
    // Scatter to 0.5 drifts each chip a little off its place (to 15°, a third of a chip); past it the crops shuffle,
    // up to a free turn and anywhere on the swatch at 1.
    float sa = clamp(uScatter / 0.5, 0.0, 1.0), sb = smoothstep(0.5, 1.0, uScatter);
    float th = (2.0 * u01(hash3(h, 1u, 0u)) - 1.0) * (0.26 * sa + (PI - 0.26) * sb);
    vec2 r2 = vec2(u01(hash3(h, 2u, 0u)), u01(hash3(h, 3u, 0u)));
    vec2 o = (2.0 * r2 - 1.0) * 0.3 * uSize * sa + r2 * uSwMm[k] * sb;
    vec2 uv = q - rel + o + mat2(cos(th), sin(th), -sin(th), cos(th)) * rel;
    // A swatch's period is the chip slab's (or one tile's). A wrapping piece's domain, the extent, is the slab over a
    // whole number: there the swatch is read that many times bigger, so it stays periodic.
    vec2 per = wr1 ? mix(uSwMm[k], uSlab1, step(uSlab1 + 0.5, uSwMm[k])) : uSwMm[k];
    c = swatch(k, uv / per, uSwLod[k]);
  }
  return uChipSw[k] == 1 ? stoneTintLab(c, uChipCol[k]) : c * uChipCol[k];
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
    vec4 pt = pPaint(ix);
#ifdef RELIEF
    if (pt.w > 0.5) continue;
#else
    if (pt.w > 0.5) { sum += wt * vec4(pt.rgb, uPlainRough); continue; }
#endif
    vec4 inst = pInst(2 * ix);
    vec4 i2 = pInst(2 * ix + 1);
    bool wr = uPoured == 1 || i2.x > 0.5;
    vec2 slab = wr ? uSlab1 : uSlab;
    vec2 q = mod(uPoured == 1 ? pe : windowAtRot(inst.xy, vec2(cos(inst.z), sin(inst.z)), pe, jj.yz), slab);
    float d, idf;
    vec2 rel;
    chipAt(q, wr, d, idf, rel);
    uint h = hash3(uint(idf * 2048.0 + 0.5), 29u, uSeed);
#ifdef RELIEF
    // Never above the piece's top (0), so the height range stays the surface's: the worn one of chips and binder sinks.
    // Depth 1.5·|relief|^1.5 mm (0.53 mm at ±0.5, 1.5 at ±1); a crisp step (the sub-samples smooth it), not a chamfer.
    float dep = 1.5 * pow(abs(uRelief), 1.5);
    float hb = uRelief > 0.0 ? -dep : 0.0, hc = uRelief < 0.0 ? -dep : 0.0;
    float ht = mix(hb, hc, smoothstep(0.0, max(0.3, 0.5 * length(uTexel)), d));
    if (d <= 0.0) {
      vec2 ho = spot(q, slab, HOLE_CELL, HOLE_P * uHoles, HOLE_R, uSeed + 41u);
      if (ho.x < 1.0) ht -= 0.5 * sqrt(1.0 - ho.x * ho.x);
    }
    sum.r += wt * ht;
#else
    vec3 col;
    float rough;
    // Per tile (never wrapping), as a batch of precast tiles: the binder a little lighter or darker, warmer or
    // cooler, and the chip mix leaning a few % toward one end of the slots. A fresh window of an even chip field alone
    // reads as the same tile.
    uint th = hash3(uint(ix), 71u, uSeed);
    float tb = wr ? 0.0 : uVariation * (u01(th) - 0.5), tw = wr ? 0.0 : uVariation * (u01(hash3(th, 1u, 0u)) - 0.5);
    float tm = wr ? 0.0 : 0.3 * uVariation * (u01(hash3(th, 2u, 0u)) - 0.5);
    if (d > 0.0) {
      int k = slotOf(h, tm);
      col = chipColour(k, h, q, rel, slab, wr && uPoured == 0);
      rough = uRoughChip + 0.12 * (u01(hash3(h, 23u, 0u)) - 0.5);
    } else {
      float cl = fbm(q, slab, vec2(80.0), uSeed + 21u, 3, 0.5) - 0.5;
      float gr = pnoise(q, slab, 0.5, uSeed + 23u) - 0.5;
      col = uBinderCol * (1.0 + 0.6 * uBCloud * cl) * (1.0 + 0.4 * uBGrain * gr) * (1.0 + 0.6 * tb) * vec3(1.0 + 0.2 * tw, 1.0, 1.0 - 0.2 * tw);
      rough = uRoughBinder;
      // Chip dust: sand-sized, whatever the chip size.
      vec2 du = spot(q, slab, DUST_CELL, 0.7 * uDust, DUST_R, uSeed + 31u);
      if (du.x < 1.0) col = slotMean(slotOf(uint(du.y), tm)) * (0.9 + 0.2 * fract(du.y * 0.618));
      vec2 ho = spot(q, slab, HOLE_CELL, HOLE_P * uHoles, HOLE_R, uSeed + 41u);
      if (ho.x < 1.0) { col *= 0.45 + 0.3 * ho.x; rough = min(1.0, rough + 0.25); }
    }
    // Per-piece variation, as the marble pass's: lighter or darker, a soft shade across the piece (none when wrapping).
    float shade = 0.0;
    if (!wr) {
      float a = PI * i2.w;
      shade = 0.05 * uVariation * clamp(dot(pe - jj.yz, vec2(cos(a), sin(a))) / 300.0, -1.0, 1.0);
    }
    col = stoneTintLab(col * (1.0 + 0.08 * uVariation * inst.w + shade), pt.rgb);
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
  return [chip, Math.min(1, Math.max(chip + 0.03, 0.65 - 0.25 * polish))];
}
