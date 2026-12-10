// Swirl marble (Cleo's v10.0 "Emerald Swirl" engine, ported): a slab-periodic mineral map baked once per
// seed and shape dials, then graded live through an N-stop OKLab ramp in the marble pass.
//
// The map is drawn into a network's V field (RGBA8, mipmapped, wrapping on the slab):
//   R matrix: layered stone body depth, calm stretches, mid-tone sheaths
//   G pale:   torn pale ribbons, split tongues, frayed threads, striated veils
//   B dark:   deep interlaminar troughs, layered valleys, one-sided vein contacts
//   A hair:   crisp thin highlight cores inside the main threads
// Motion comes from 24 RK2 steps of divergence-free curl velocity (isotropic Fourier rings, baked on the
// CPU once), so the layers fold into hooks and S-bends without bullseyes. Everything is periodic: the
// noise and velocity textures wrap, every frequency is a whole number per slab axis, and the layer
// direction is a whole-number lattice vector.
// Pure WebGL2; no scan data. Every number below is Cleo's locked v10.0 tuning unless a comment says so.

import { DataTexture, DataUtils, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three';
import type { Marble } from '../editor/material';
import { mulberry32 } from '../kernel/fuzz';
import { hash32 } from './veins';

/** Shape dials held at Cleo's locked Emerald values; only swirl, balance, busy and seed are user dials. */
export const SWIRL_LOCKED = { billow: 0.04, blot: 0.56, fray: 0.9, boldness: 1.02, tear: 0.94, depth: 0.78 } as const;

/** Swirl energy from the 0–1 swirl slider: 0.15–1.4, the prototype's range (locked Emerald 0.96 ≈ slider 0.65). */
export const swirlEnergy = (swirl: number): number => 0.15 + 1.25 * swirl;

/** The 8 whole-number layer normals of the prototype; [0, 1] lays the layers along +x, as the vein network runs. */
export const BED_DIRS: [number, number][] = [[0, 1], [1, 2], [1, 1], [2, 1], [1, 0], [2, -1], [1, -1], [1, -2]];

/** The lattice normal nearest to layers running at flowDeg (for pieces that wrap, whose window is never turned). */
export function bedDirFor(flowDeg: number): [number, number] {
  const t = flowDeg * Math.PI / 180, n = [-Math.sin(t), Math.cos(t)];
  let best = BED_DIRS[0], bd = -1;
  for (const d of BED_DIRS) {
    const c = Math.abs(d[0] * n[0] + d[1] * n[1]) / Math.hypot(d[0], d[1]);
    if (c > bd) { bd = c; best = d; }
  }
  return best;
}

/** Whole slab units per axis: the prototype's frame is 1600 mm a unit (a 3200 × 1600 slab is [2, 1]). */
export const swirlAspect = (slab: [number, number]): [number, number] => [Math.max(1, Math.round(slab[0] / 1600)), Math.max(1, Math.round(slab[1] / 1600))];

/** Per-seed offsets into the noise texture, and a small float seed for the in-shader hashes. */
export function swirlSeed(seed: number): { off: [number, number]; s: number } {
  const r = mulberry32(hash32(seed >>> 0, 41));
  return { off: [r(), r()], s: 1 + (hash32(seed >>> 0, 43) % 997) };
}

/** The 3 colours as ramp stops when the material has no tones of its own: vein (dark) → base → fine (light). */
export const stopsOf = (m: Marble): string[] => (m.tones && m.tones.length >= 2 ? m.tones : [m.colours.vein, m.colours.base, m.colours.fine]);

// --- Startup textures -----------------------------------------------------------------------------------

/** 512² RGBA8 periodic quintic value noise, lattices 4, 8, 16, 32 in R, G, B, A. */
function noiseData(size = 512): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const gridN = [4, 8, 16, 32];
  const tables = gridN.map((n, ch) => {
    const rng = mulberry32(1337 + ch * 7919);
    const t = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) t[i] = rng();
    return t;
  });
  const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const idx = (y * size + x) * 4;
    for (let ch = 0; ch < 4; ch++) {
      const n = gridN[ch], tbl = tables[ch];
      const u = (x / size) * n, v = (y / size) * n;
      const i0 = Math.floor(u) % n, j0 = Math.floor(v) % n, i1 = (i0 + 1) % n, j1 = (j0 + 1) % n;
      const fx = fade(u - Math.floor(u)), fy = fade(v - Math.floor(v));
      const a = tbl[j0 * n + i0] + (tbl[j0 * n + i1] - tbl[j0 * n + i0]) * fx;
      const b = tbl[j1 * n + i0] + (tbl[j1 * n + i1] - tbl[j1 * n + i0]) * fx;
      data[idx + ch] = Math.round((a + (b - a) * fy) * 255);
    }
  }
  return data;
}

/** One band of divergence-free velocity: the exact curl of random Fourier modes with |k| in [kMin, kMax], RMS-normalised. */
function curlBand(size: number, kMin: number, kMax: number, maxModes: number, seed: number, targetRms: number, falloff: number): { vx: Float32Array; vy: Float32Array } {
  const TWO_PI = Math.PI * 2;
  const rng = mulberry32(seed);
  const kMaxI = Math.ceil(kMax);
  const cands: [number, number, number][] = [];
  for (let kx = 0; kx <= kMaxI; kx++) for (let ky = -kMaxI; ky <= kMaxI; ky++) {
    if (kx === 0 && ky <= 0) continue; // upper half-plane: no duplicate conjugate modes
    const r = Math.hypot(kx, ky);
    if (r >= kMin && r <= kMax) cands.push([kx, ky, r]);
  }
  for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
  const modes = cands.slice(0, Math.min(maxModes, cands.length)).map(([kx, ky, r]) => {
    const amp = (0.55 + 0.45 * rng()) / Math.pow(r, falloff);
    const phi = rng() * TWO_PI;
    const dTh = TWO_PI * kx / size;
    return { ky, phi, vxAmp: -amp * ky, vyAmp: amp * kx, cs: Math.cos(dTh), ss: Math.sin(dTh) };
  });
  const vx = new Float32Array(size * size), vy = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (const md of modes) {
      const th0 = TWO_PI * md.ky * (y / size) + md.phi;
      let s = Math.sin(th0), c = Math.cos(th0);
      for (let x = 0; x < size; x++) {
        vx[row + x] += md.vxAmp * s; vy[row + x] += md.vyAmp * s;
        const ns = s * md.cs + c * md.ss;
        c = c * md.cs - s * md.ss; s = ns;
      }
    }
  }
  let sumSq = 0;
  for (let i = 0; i < vx.length; i++) sumSq += vx[i] * vx[i] + vy[i] * vy[i];
  const k = targetRms / (Math.sqrt(sumSq / vx.length) || 1);
  for (let i = 0; i < vx.length; i++) { vx[i] *= k; vy[i] *= k; }
  return { vx, vy };
}

/** Macro|mid and fine|micro velocity, 256² each, as half floats (filterable everywhere in WebGL2). */
function curlData(size = 256): [Uint16Array, Uint16Array] {
  const mac = curlBand(size, 1.0, 2.55, 12, 4111, 0.54, 1.45);
  const mid = curlBand(size, 3.4, 6.8, 18, 12347, 0.50, 1.25);
  const fin = curlBand(size, 9.0, 14.0, 18, 27109, 0.46, 1.15);
  const mic = curlBand(size, 17.0, 23.0, 14, 44221, 0.42, 1.15);
  const d0 = new Uint16Array(size * size * 4), d1 = new Uint16Array(size * size * 4);
  const h = DataUtils.toHalfFloat;
  for (let i = 0; i < size * size; i++) {
    d0[4 * i] = h(mac.vx[i]); d0[4 * i + 1] = h(mac.vy[i]); d0[4 * i + 2] = h(mid.vx[i]); d0[4 * i + 3] = h(mid.vy[i]);
    d1[4 * i] = h(fin.vx[i]); d1[4 * i + 1] = h(fin.vy[i]); d1[4 * i + 2] = h(mic.vx[i]); d1[4 * i + 3] = h(mic.vy[i]);
  }
  return [d0, d1];
}

export interface SwirlTextures { noise: DataTexture; curl: DataTexture; curlFine: DataTexture; dispose(): void }

/** The three startup textures (~30 ms of CPU, so made on the first swirl bake, not at load). */
export function createSwirlTextures(): SwirlTextures {
  const noise = new DataTexture(noiseData(), 512, 512, RGBAFormat, UnsignedByteType);
  noise.wrapS = noise.wrapT = RepeatWrapping;
  noise.minFilter = LinearMipmapLinearFilter; noise.magFilter = LinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  const [d0, d1] = curlData();
  const vel = (d: Uint16Array): DataTexture => {
    const t = new DataTexture(d, 256, 256, RGBAFormat, HalfFloatType);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = t.magFilter = LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  };
  const curl = vel(d0), curlFine = vel(d1);
  return { noise, curl, curlFine, dispose() { noise.dispose(); curl.dispose(); curlFine.dispose(); } };
}

// --- The geology pass -----------------------------------------------------------------------------------

/**
 * The mineral map over one slab, per field texel (uv = texel / uFieldN, so 0–1 is the whole slab).
 * uAspect: whole slab units per axis; uBedDir: the layers' lattice normal.
 */
export const SWIRL_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uNoise;
uniform sampler2D uCurl;     // RG macro, BA mid
uniform sampler2D uCurlFine; // RG fine, BA micro
uniform vec2 uSeedOff, uAspect, uFieldN, uBedDir;
uniform float uSwirl, uBillow, uBlot, uSeed, uBalance, uZoneContrast, uFray, uBoldness, uTear, uDepth;
uniform int uOne;

vec2 warpVec(vec2 uv, float scale, vec2 off) {
  float s = max(1.0, floor(scale + 0.5));
  vec4 a = texture(uNoise, uv * s + off);
  vec4 b = texture(uNoise, uv * s + off + vec2(0.41, 0.29));
  return (vec2(a.r * 0.62 + a.g * 0.38, b.r * 0.62 + b.g * 0.38) - 0.5) * 2.0;
}

vec2 viscousVel(vec2 uv, int tier, float sc, vec2 offM, vec2 offM2, vec2 offD, vec2 offF) {
  vec2 s = vec2(sc) * uAspect;
  if (tier == 3) {
    vec4 cf = texture(uCurlFine, uv * s + offF);
    return (cf.rg * 0.80 + cf.ba * 0.20) / uAspect;
  } else if (tier == 2) {
    float tNoise = texture(uNoise, uv * s + uSeedOff + vec2(0.59, 0.23)).r;
    float turb = mix(0.36, 1.0, smoothstep(0.28, 0.80, tNoise));
    return (texture(uCurl, uv * s + offD).ba * turb) / uAspect;
  } else if (tier == 1) {
    vec2 vMac = texture(uCurl, uv * s + offM).rg;
    float ph1 = 6.2831853 * (uv.x * uAspect.x + uv.y * uAspect.y + uSeedOff.x);
    return (vMac * 0.94 + vec2(1.0, -1.0) * (0.14 * cos(ph1))) / uAspect;
  } else {
    // Full-slab period, so the two halves of a 2:1 slab never repeat.
    vec2 vMac2 = texture(uCurl, uv * vec2(sc) + offM2).rg;
    float ph2 = 6.2831853 * (uv.x - uv.y + uSeedOff.y + 0.37);
    return (vMac2 * 0.94 + vec2(1.0, 1.0) * (0.12 * cos(ph2))) / uAspect;
  }
}

// A crisp-edged periodic thread; fwS is the phase's own screen derivative, so the edge never shows the wrap.
float lamThread(float u, float center, float halfW, float fwS, float tear, float softBias) {
  float d = abs(u - center);
  float w = max(0.003, halfW + tear);
  float edge = mix(max(fwS * 1.02, 0.010), max(fwS * 2.05, 0.056), softBias);
  return 1.0 - smoothstep(w, w + edge, d);
}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float safePow(float x, float e) { return x > 0.0 ? pow(x, e) : 0.0; }

void main() {
  vec2 uv = gl_FragCoord.xy / uFieldN;
  float sc = 1.0;
  vec2 offF  = uSeedOff + vec2(0.41, 0.83);
  vec2 offD  = uSeedOff + vec2(0.67, 0.21);
  vec2 offM  = uSeedOff + vec2(0.11, 0.43);
  vec2 offM2 = uSeedOff + vec2(0.57, 0.19);

  // Calm and busy zones.
  vec2 qZone = uv + warpVec(uv, 1.0 * sc, uSeedOff + vec2(0.31, 0.83)) * (0.08 / sc);
  vec4 zTex  = texture(uNoise, qZone * (sc * 1.0) * uAspect + uSeedOff + vec2(0.23, 0.47));
  float zNorm = smoothstep(0.24, 0.76, zTex.r * 0.65 + zTex.g * 0.35);
  float activeZone = clamp(mix(0.54, zNorm, mix(0.18, 1.32, uZoneContrast)), 0.0, 1.0);
  float quietMass  = smoothstep(0.48, 0.16, zNorm) * clamp(uZoneContrast * 1.35, 0.0, 1.0);

  // 24 RK2 steps back along the curl flow: fine wobble, mid eddies, then two macro stages.
  vec2 q = uv;
  vec2 qCalm = uv;
  float calmDamp = 1.0 - quietMass * 0.48;
  float zoneTurb = mix(mix(0.80, 0.32, uZoneContrast), mix(1.04, 1.24, uZoneContrast), activeZone);
  float fAmt = uSwirl * mix(0.50, 0.68, smoothstep(0.08, 0.65, uBillow)) * zoneTurb * calmDamp;
  float dAmt = uSwirl * mix(0.74, 0.88, smoothstep(0.08, 0.65, uBillow)) * zoneTurb * calmDamp;
  float mAmt = uSwirl * mix(1.00, 0.86, uBillow) * mix(0.88, 1.12, activeZone);
  for (int k = 0; k < 24 * uOne; k++) {
    int tier = k < 4 ? 3 : (k < 12 ? 2 : (k < 18 ? 1 : 0));
    float dt = tier == 3 ? (0.0008 * fAmt / sc) : (tier == 2 ? (0.0056 * dAmt / sc) : (0.0235 * mAmt / sc));
    vec2 v1 = viscousVel(q, tier, sc, offM, offM2, offD, offF);
    vec2 v2 = viscousVel(q - v1 * (dt * 0.5), tier, sc, offM, offM2, offD, offF);
    q -= v2 * dt;
    if (k == 17) qCalm = q;
  }

  // How far the flow stretched this texel: fine strata fade in high shear, so they never barcode.
  vec2 basePx = max(fwidth(uv), vec2(1e-5));
  float stretchX = length(vec2(dFdx(q.x), dFdy(q.x))) / basePx.x;
  float stretchY = length(vec2(dFdx(q.y), dFdy(q.y))) / basePx.y;
  float stretchRatio = max(stretchX, stretchY);
  float hiStretch = smoothstep(2.1, 4.6, stretchRatio);
  float stretchFade = 1.0 - hiStretch * 0.84;

  vec4 nPre1 = texture(uNoise, uv    * (sc * 5.0) * uAspect + uSeedOff + vec2(0.27, 0.63));
  vec4 nPre2 = texture(uNoise, qCalm * (sc * 4.0) * uAspect + uSeedOff + vec2(0.71, 0.31));

  float fineRock = mix(0.62, 1.0, smoothstep(0.10, 0.55, uBillow));
  vec2 qRock = q + (warpVec(qCalm, 5.0 * sc,  uSeedOff + vec2(0.19, 0.73)) * (0.0068 / sc) * (1.0 - quietMass * 0.52)
                  + warpVec(q,     11.0 * sc, uSeedOff + vec2(0.77, 0.29)) * (0.0022 / sc) * fineRock * stretchFade * (1.0 - quietMass * 0.58)
                  + warpVec(uv,    20.0 * sc, uSeedOff + vec2(0.43, 0.61)) * (0.0010 / sc) * smoothstep(0.12, 0.55, uBillow)) * uTear;

  vec4 mA = texture(uNoise, qRock * (sc * 1.0)  * uAspect + uSeedOff + vec2(0.13, 0.59));
  vec4 mB = texture(uNoise, qRock * (sc * 2.0)  * uAspect + uSeedOff + vec2(0.67, 0.23));
  vec4 mC = texture(uNoise, qCalm * (sc * 1.0)  * uAspect + uSeedOff + vec2(0.41, 0.83));
  vec4 mD = texture(uNoise, qRock * (sc * 4.0)  * uAspect + uSeedOff + vec2(0.29, 0.71));
  vec4 mE = texture(uNoise, qCalm * (sc * 2.0)  * uAspect + uSeedOff + vec2(0.83, 0.17));
  vec4 mF = texture(uNoise, qRock * (sc * 8.0)  * uAspect + uSeedOff + vec2(0.53, 0.37));
  vec4 mG = texture(uNoise, qRock * (sc * 16.0) * uAspect + uSeedOff + vec2(0.17, 0.89));
  vec4 nMicro1 = texture(uNoise, qRock * (sc * 18.0) * uAspect + uSeedOff + vec2(0.73, 0.19));
  vec4 nMicro2 = texture(uNoise, uv    * (sc * 28.0) * uAspect + uSeedOff + vec2(0.31, 0.57));

  float granCoarse = mB.g * 0.42 + mD.r * 0.36 + mD.g * 0.22;
  float granMid    = mD.b * 0.34 + mF.r * 0.34 + mF.g * 0.32;
  float granFine   = mF.b * 0.30 + mG.r * 0.30 + nMicro1.b * 0.24 + nMicro2.a * 0.16;
  float stoneDust  = granMid * 0.38 + granFine * 0.42 + nMicro1.a * 0.20;
  float stoneMottle = stoneDust - 0.5;
  float fineSediment = (granFine * 0.62 + nMicro2.b * 0.38) - 0.5;

  // One continuum over uBillow: laminated strata (0), fine 2D wisps (0.5), rounded chambers (1).
  float strataMix  = 1.0 - smoothstep(0.14, 0.74, uBillow);
  float wispMix    = sin(3.14159265 * clamp(uBillow, 0.0, 1.0)) * 0.96 + smoothstep(0.55, 1.0, uBillow) * 0.28;
  float chamberMix = smoothstep(0.48, 0.92, uBillow);

  vec4 mSlab = texture(uNoise, qCalm * vec2(sc) + uSeedOff + vec2(0.51, 0.29));
  float bShift     = uBalance * 0.52;
  float midField   = mB.r * 0.36 + mB.g * 0.24 + mD.r * 0.24 + mA.r * 0.16;
  float mRaw       = smoothstep(0.20 - bShift, 0.80 - bShift, mix(midField, mA.r * 0.38 + mC.r * 0.32 + mSlab.g * 0.30, smoothstep(0.25, 0.85, uBillow)));
  float macroRiver = clamp(mix(0.50 + uBalance * 0.45, mRaw, mix(0.28, 0.96, uZoneContrast)), 0.0, 1.0);

  // Chambers (billow stones): skipped when chamberMix == 0 (locked laminated strata).
  float chamberBody = 0.0, chamberVar = 0.0, chamberPale = 0.0, channelRiver = 0.0, chamberSeam1 = 0.0, chamberSeam2 = 0.0;
  if (chamberMix > 0.0) {
    vec2 qCloud = mix(qCalm, qRock, 0.38)
                + warpVec(qRock, 3.0 * sc, uSeedOff + vec2(0.29, 0.81)) * (0.026 / sc)
                + warpVec(qRock, 7.0 * sc, uSeedOff + vec2(0.71, 0.19)) * (0.010 / sc);
    vec4 cT1 = texture(uNoise, qCloud * (sc * 2.0) * uAspect + uSeedOff + vec2(0.37, 0.61));
    vec4 cT2 = texture(uNoise, qCloud * (sc * 4.0) * uAspect + uSeedOff + vec2(0.83, 0.27));
    float cPot1 = clamp(0.5 + ((cT1.g * 0.48 + cT1.r * 0.28 + cT2.r * 0.24) - 0.5) * 1.45, 0.0, 1.0);
    float cPot2 = clamp(0.5 + ((cT2.g * 0.46 + mD.r * 0.30 + mF.r * 0.24) - 0.5) * 1.45, 0.0, 1.0);
    float ridgeD1 = abs(cPot1 * 2.0 - 1.0);
    float ridgeD2 = abs(cPot2 * 2.0 - 1.0);
    chamberBody  = smoothstep(0.08, 0.50, ridgeD1) * mix(0.66, 1.18, smoothstep(0.06, 0.54, ridgeD2));
    chamberVar   = smoothstep(0.22 - uBalance * 0.35, 0.80 - uBalance * 0.35, cT1.b * 0.42 + mA.g * 0.30 + granCoarse * 0.28);
    float chamberFroth = smoothstep(0.18, 0.84, stoneDust * 0.44 + granMid * 0.32 + granCoarse * 0.24) * mix(0.74, 1.18, granFine);
    chamberPale  = clamp(chamberBody * mix(0.20, 0.96, chamberVar) * mix(0.64, 1.16, chamberFroth), 0.0, 1.0) * chamberMix;
    channelRiver = (1.0 - smoothstep(0.04, 0.32, ridgeD1)) * mix(0.45, 1.0, 1.0 - chamberVar * 0.45) * chamberMix;
    float fwR1 = max(fwidth(ridgeD1), 0.006);
    float fwR2 = max(fwidth(ridgeD2), 0.008);
    chamberSeam1 = (1.0 - smoothstep(0.006, max(0.042, fwR1 * 2.0), ridgeD1)) * smoothstep(0.18, 0.72, 1.0 - mF.r * 0.50 - granFine * 0.50) * chamberMix;
    chamberSeam2 = (1.0 - smoothstep(0.005, max(0.034, fwR2 * 1.9), ridgeD2)) * smoothstep(0.28, 0.78, 1.0 - mB.g * 0.50 - mF.b * 0.50) * chamberMix * 0.78;
  }

  // Wisps (dense slate stones).
  vec4 wT1 = texture(uNoise, qRock * (sc * 2.0) * uAspect + uSeedOff + vec2(0.19, 0.43));
  vec4 wT2 = texture(uNoise, qRock * (sc * 4.0) * uAspect + uSeedOff + vec2(0.61, 0.87));
  vec4 wT3 = texture(uNoise, qRock * (sc * 8.0) * uAspect + uSeedOff + vec2(0.43, 0.17));
  float wPaleRaw   = clamp(0.5 + ((wT1.r * 0.30 + wT2.g * 0.32 + wT3.r * 0.24 + mG.g * 0.14) - 0.5) * 1.85, 0.0, 1.0);
  float wDarkRaw   = clamp(0.5 + ((wT1.b * 0.30 + wT2.a * 0.32 + wT3.b * 0.24 + mG.r * 0.14) - 0.5) * 1.85, 0.0, 1.0);
  float wPaleSharp = smoothstep(0.44 - uBalance * 0.32, 0.78 - uBalance * 0.32, wPaleRaw + (granMid - 0.5) * 0.22);
  float wPaleFine  = smoothstep(0.54 - uBalance * 0.28, 0.84 - uBalance * 0.28, wT2.g * 0.52 + wT3.g * 0.48) * smoothstep(0.32, 0.74, wPaleRaw);
  float wDarkSharp = smoothstep(0.42 + uBalance * 0.30, 0.78 + uBalance * 0.30, wDarkRaw + (0.5 - granMid) * 0.22);
  float wDarkFine  = smoothstep(0.52 + uBalance * 0.28, 0.84 + uBalance * 0.28, wT2.b * 0.52 + wT3.a * 0.48) * smoothstep(0.30, 0.72, wDarkRaw);
  float wispPale2D = clamp(max(wPaleSharp * 0.88, wPaleFine * 1.05)
                         * mix(0.42, 1.18, smoothstep(0.14, 0.84, macroRiver * 0.58 + wT1.g * 0.42)), 0.0, 1.0) * wispMix;
  float wispDark2D = clamp(max(wDarkSharp * 0.92, wDarkFine * 1.02)
                         * mix(0.42, 1.18, smoothstep(0.14, 0.84, (1.0 - macroRiver) * 0.56 + (1.0 - wT1.r) * 0.44)), 0.0, 1.0) * wispMix;
  float wispCloudM = clamp(0.12 + macroRiver * 0.34 + wPaleRaw * 0.28 + (1.0 - wDarkRaw) * 0.16 + stoneMottle * 0.24, 0.0, 1.0);

  float currentSpace = clamp(strataMix * 0.92 + 0.08, 0.0, 1.0) * (1.0 - chamberPale * 0.82);

  // Mostly one-directional layers folded by the flow, with uneven spacing from a 1D noise of themselves.
  float Nint = 2.0;
  float dirScale = 1.41421356 / max(1.0, length(uBedDir));
  vec2 orthoDir  = vec2(-uBedDir.y, uBedDir.x);
  float bedCoord  = (qRock.x * uAspect.x * uBedDir.x + qRock.y * uAspect.y * uBedDir.y) * sc;
  float bedCoord2 = (qCalm.x * uAspect.x * orthoDir.x + qCalm.y * uAspect.y * orthoDir.y) * sc;

  // Fine detail 2:1 along the layers inside bands; rough unaligned grit where bands meet or tear.
  vec4 nFlow1 = texture(uNoise, vec2(bedCoord * 4.0, bedCoord2 * 2.0) + uSeedOff + vec2(0.19, 0.53));
  vec4 nFlow2 = texture(uNoise, vec2(bedCoord * 8.0, bedCoord2 * 4.0) + uSeedOff + vec2(0.63, 0.29));
  vec4 nRough = texture(uNoise, uv * (sc * 12.0) * uAspect + uSeedOff + vec2(0.47, 0.83));
  float roughGrit = (nPre1.a * 0.42 + nRough.g * 0.36 + mF.g * 0.22 * stretchFade) - 0.5;

  float Ndir     = max(1.0, floor(Nint * dirScale + 0.5));
  float gentleDrift = (mA.r - 0.5) * 0.36 + (mB.g - 0.5) * 0.24;
  float sBase       = bedCoord * Ndir + gentleDrift;
  float selfN1   = texture(uNoise, vec2(sBase / Ndir + uSeedOff.x, 0.27 + uSeedOff.y * 0.5)).r - 0.5;
  float selfN2   = texture(uNoise, vec2(sBase / Ndir + uSeedOff.x + 0.37, 0.71)).g - 0.5;
  float unevenW  = selfN1 * 0.78 + selfN2 * 0.34 + (mB.r - 0.5) * 0.24;

  float uPreview    = fract(sBase + unevenW);
  float nearContact = max(exp(-abs(uPreview - 0.32) * 10.0), max(exp(-abs(uPreview - 0.78) * 10.0), exp(-abs(uPreview - 0.18) * 11.0)));

  float midTear   = ((nFlow1.r * 0.44 + nPre2.g * 0.34 + mB.r * 0.22) - 0.5) * uTear;
  float rockTear  = (mix((nFlow1.g * 0.54 + nFlow2.r * 0.26 * stretchFade + nPre2.r * 0.20) - 0.5, roughGrit, nearContact * 0.65)) * uTear;
  float microTear = (mix(((nFlow1.b * 0.55 + nFlow2.g * 0.45) - 0.5) * stretchFade, roughGrit, nearContact * 0.78)) * uTear;

  float sPhase   = sBase + unevenW + midTear * 0.18 + microTear * 0.06;
  float fwS      = fwidth(sPhase);
  float uLam     = fract(sPhase);
  int nDirI      = int(Ndir);
  float idLam    = float(((int(floor(sPhase)) % nDirI) + nDirI) % nDirI);

  float sSub   = sPhase * 4.0  + selfN2 * 0.55 + rockTear * 0.19 + microTear * 0.07;
  float fwSub  = fwidth(sSub);
  float uSub   = fract(sSub);
  float sRib   = sPhase * 7.0  + selfN1 * 0.48 + mix(nFlow1.g - 0.5, roughGrit, nearContact * 0.55) * 0.34 + rockTear * 0.15;
  float fwRib  = fwidth(sRib);
  float uRib   = fract(sRib);
  float sFine  = sPhase * 12.0 + selfN2 * 0.38 + mix(nFlow2.r - 0.5, roughGrit, nearContact * 0.65) * 0.30 + microTear * 0.10;
  float fwFine = fwidth(sFine);
  float uFine  = fract(sFine);

  float N2        = max(1.0, floor(Ndir * 0.5 + 0.5));
  float sPhase2   = bedCoord2 * N2 + (mC.g - 0.5) * 0.55 + (mB.r - 0.5) * 0.28 + midTear * 0.16;
  float fwS2      = fwidth(sPhase2);
  float uLam2     = fract(sPhase2);
  int n2I         = int(N2);
  float idLam2    = float(((int(floor(sPhase2)) % n2I) + n2I) % n2I);

  float hA = hash11(idLam  + uSeed * 1.73);
  float hB = hash11(idLam  + uSeed * 4.19 + 17.0);
  float hC = hash11(idLam2 + uSeed * 2.91 + 53.0);

  // The stone body, packed with fine strata running along each layer.
  float frayAmt     = clamp(uFray, 0.0, 1.0);
  float bodyWave    = smoothstep(0.08, 0.92, 0.5 + 0.5 * sin(6.2831853 * (uLam + 0.18 * mB.r)));
  float bodyWave2   = smoothstep(0.10, 0.90, 0.5 + 0.5 * sin(6.2831853 * (uLam2 + 0.22 * mC.g)));
  float flowGrain   = (nFlow1.b * 0.55 + nFlow2.b * 0.45) * stretchFade + 0.5 * (1.0 - stretchFade);
  float internalLam = lamThread(uSub,  0.50, 0.14, fwSub,  microTear * 0.016, 0.04) * (1.0 - quietMass * 0.40) * currentSpace;
  float ribStrataA  = lamThread(uRib,  0.28, 0.13, fwRib,  microTear * 0.016, 0.02) * currentSpace * stretchFade;
  float ribStrataB  = lamThread(uRib,  0.71, 0.11, fwRib, -microTear * 0.014, 0.02) * currentSpace * stretchFade;
  float ribStrata   = max(ribStrataA, ribStrataB * 0.85) * (1.0 - quietMass * 0.35);
  float fineStrataA = lamThread(uFine, 0.36, 0.12, fwFine, microTear * 0.016, 0.02) * (1.0 - quietMass * 0.48) * currentSpace * frayAmt * stretchFade;
  float fineStrataB = lamThread(uFine, 0.78, 0.10, fwFine, -microTear * 0.014, 0.02) * (1.0 - quietMass * 0.48) * currentSpace * frayAmt * stretchFade;
  float fineStrata  = max(fineStrataA, fineStrataB * 0.85);
  float dustBodyAmt = mix(0.02, 0.24, smoothstep(0.10, 0.65, uBillow));
  float matrixR     = clamp(0.12 + macroRiver * 0.42 + bodyWave * 0.15 * currentSpace + bodyWave2 * 0.09 * uDepth * currentSpace
                          + (internalLam - 0.5) * 0.24 + (ribStrata - 0.42) * 0.28 + (fineStrata - 0.45) * 0.22
                          + (flowGrain - 0.5) * 0.16 * currentSpace + stoneMottle * dustBodyAmt, 0.0, 1.0);
  matrixR = mix(matrixR, wispCloudM, clamp(wispMix * 0.62, 0.0, 0.75));
  matrixR = mix(matrixR, clamp(0.18 + chamberBody * 0.64 * mix(0.45, 1.05, chamberVar) + stoneMottle * 0.18, 0.0, 1.0), chamberMix * 0.78);
  float quietTone = mix(0.22, 0.46, smoothstep(0.20, 0.78, mB.g * 0.42 + mC.r * 0.33 + bodyWave * 0.25))
                  + (internalLam - 0.5) * 0.12 + (ribStrata - 0.42) * 0.14;
  matrixR = mix(matrixR, clamp(quietTone, 0.0, 1.0), quietMass * 0.48 * mix(1.0, 0.35, uBillow));

  // Pale layer: folded torn strips that end, veils, and sharp threads.
  float softS      = mix(0.03, 0.58, uBillow);
  float busyScale  = (1.0 - quietMass * 0.70) * currentSpace;
  float focalRaw   = macroRiver * 0.46 + mB.g * 0.24 + mD.r * 0.18 + mA.b * 0.12 + uBalance * 0.32;
  float blotAmt    = clamp(uBlot, 0.0, 1.0);
  float blotCell   = mB.b * 0.48 + mD.r * 0.32 + mA.b * 0.20 + midTear * 0.16;
  float blotBreak  = mix(1.0, smoothstep(0.30, 0.72, blotCell), blotAmt * 0.78);
  float focalGate  = smoothstep(0.36, 0.74, focalRaw + midTear * 0.15) * busyScale * mix(1.0, blotBreak, 0.52);
  float coreTaper  = safePow(focalGate, 1.18);
  float frayGate   = smoothstep(0.22, 0.68, focalRaw + midTear * 0.16) * busyScale;
  float subGate    = smoothstep(0.38, 0.76, (mB.r * 0.42 + mD.g * 0.36 + macroRiver * 0.22 + uBalance * 0.28) + midTear * 0.15) * busyScale;

  // Staggered ends per strip, so no single bright diagonal repeats across tiled slabs.
  float diagBreak = smoothstep(0.36, 0.62, mB.b * 0.42 + mD.r * 0.34 + mSlab.g * 0.24 + midTear * 0.20);
  float endMain  = smoothstep(0.34, 0.58, mB.b * 0.46 + mD.g * 0.34 + mC.r * 0.20 + midTear * 0.22) * mix(0.40, 1.0, diagBreak);
  float endAlt   = smoothstep(0.38, 0.62, (1.0 - mB.b) * 0.46 + mD.b * 0.34 + (1.0 - mSlab.g) * 0.20 - midTear * 0.20);
  float endC1    = smoothstep(0.36, 0.58, mB.r * 0.46 + mD.b * 0.34 + mA.g * 0.20 + rockTear * 0.22);
  float endC2    = smoothstep(0.40, 0.62, mB.g * 0.46 + mD.a * 0.34 + mC.b * 0.20 - rockTear * 0.20);
  float endC3    = smoothstep(0.32, 0.56, mD.r * 0.48 + mB.a * 0.32 + mA.b * 0.20 + midTear * 0.22);
  float endC4    = smoothstep(0.42, 0.64, mF.r * 0.44 + mB.b * 0.36 + mC.g * 0.20 - midTear * 0.20);

  float paleGrow   = clamp(1.0 + uBalance * 1.15, 0.42, 1.85) * uBoldness;
  float darkShrink = clamp(1.0 - uBalance * 1.05, 0.35, 1.75) * mix(0.65, 1.25, clamp((uBoldness - 0.3) / 1.5, 0.0, 1.0));
  float brightEnv  = smoothstep(0.14, 0.62, macroRiver * 0.58 + mB.g * 0.42 + uBalance * 0.30);

  float swellMod   = smoothstep(0.20, 0.84, mB.r * 0.55 + mA.g * 0.45);
  float paleDepth1 = mix(1.0, mix(0.56, 1.00, smoothstep(0.18, 0.80, mB.r * 0.52 + mD.g * 0.48)), uDepth);
  float paleDepth2 = mix(1.0, mix(0.36, 0.94, smoothstep(0.22, 0.82, mE.g * 0.52 + mF.r * 0.48)), uDepth);
  float darkDepth1 = mix(1.0, mix(0.42, 0.94, smoothstep(0.18, 0.82, (1.0 - macroRiver) * 0.52 + mD.b * 0.48)), uDepth);
  float darkDepth2 = mix(1.0, mix(0.26, 0.82, smoothstep(0.22, 0.84, (1.0 - mB.g) * 0.52 + mF.g * 0.48)), uDepth);

  float tearTip    = max(max(4.0 * endMain * (1.0 - endMain), 4.0 * endAlt * (1.0 - endAlt)),
                         max(4.0 * endC1 * (1.0 - endC1),     4.0 * endC3 * (1.0 - endC3)));
  float edgeTear1  = midTear * 0.026 + microTear * 0.014 + roughGrit * (0.018 * max(nearContact, tearTip)) * uTear;
  float edgeTear2  = (mF.g - 0.5) * 0.018 * uTear - midTear * 0.014 + roughGrit * (0.016 * tearTip) * uTear;
  float blotTear   = midTear * 0.040 + (mB.r - 0.5) * 0.020 * uTear + roughGrit * (0.022 * max(nearContact, tearTip)) * uTear;
  float crossAmt   = mix(0.15, 1.15, uDepth);

  float mainW    = min(0.21, mix(0.016, 0.088, swellMod * (0.55 + 0.45 * hA)) * paleGrow) * coreTaper * endMain;
  float pMainRaw = lamThread(uLam, 0.32, mainW, fwS, edgeTear1, softS * 0.80);
  float blotPeak   = smoothstep(0.46, 0.76, blotCell) * smoothstep(0.36, 0.72, focalRaw) * busyScale * blotAmt * endMain;
  float blotW      = min(0.25, mix(0.050, 0.150, blotPeak) * paleGrow);
  float blotBody   = lamThread(uLam, 0.32, blotW * blotPeak, fwS, blotTear, softS * 0.42);
  float ribCut     = max(lamThread(uRib,  0.50, 0.14, fwRib,  midTear * 0.016, 0.02) * 0.72,
                         lamThread(uFine, 0.78, 0.12, fwFine, microTear * 0.014, 0.02) * 0.56) * stretchFade * frayAmt;
  float splitCleft = max(lamThread(uSub, 0.44, mix(0.07, 0.22, 1.0 - blotPeak), fwSub, midTear * 0.020, 0.02) * 0.84,
                         ribCut * 0.90)
                   * smoothstep(0.10, 0.78, 1.0 - blotPeak * 0.56) * frayAmt;
  float pBlot      = blotBody * (1.0 - splitCleft) * paleDepth1 * mix(0.78, 1.0, brightEnv);

  float innerSlit = max(lamThread(uSub, 0.25, 0.12, fwSub, midTear * 0.018, 0.02) * 0.60, ribCut * 0.78) * smoothstep(0.022, 0.074, mainW) * frayAmt;
  float altW     = min(0.15, mix(0.014, 0.068, (1.0 - swellMod) * (0.55 + 0.45 * hB)) * paleGrow) * coreTaper * endAlt;
  float pAlt     = lamThread(uLam, 0.78 + selfN2 * 0.04, altW, fwS, edgeTear2, softS * 0.75) * (1.0 - ribCut * 0.65) * paleDepth1 * mix(0.68, 0.96, brightEnv);
  float pMain    = max(max(pMainRaw * (1.0 - innerSlit) * paleDepth1 * mix(0.70, 1.0, brightEnv), pBlot), pAlt);
  float pTail    = lamThread(uLam, 0.32, mix(0.005, 0.020, swellMod) * paleGrow * frayGate * endMain, fwS, edgeTear2, softS * 0.80) * paleDepth2 * 0.94 * brightEnv;
  float pComp1 = lamThread(uLam, 0.18 + selfN1 * 0.04, mix(0.005, 0.022, hB) * paleGrow * frayGate * endC1, fwS, edgeTear2, softS * 0.80) * paleDepth2 * 0.96 * frayAmt * brightEnv;
  float pComp2 = lamThread(uLam, 0.26 - selfN2 * 0.03, mix(0.004, 0.017, 1.0 - hB) * paleGrow * focalGate * endC2, fwS, edgeTear1 * 0.8, softS * 0.75) * paleDepth2 * 0.94 * frayAmt * brightEnv;
  float pComp3 = lamThread(uLam, 0.44 + selfN2 * 0.05, mix(0.006, 0.026, fract(hA + hB)) * paleGrow * frayGate * endC3, fwS, edgeTear1 * 0.9, softS * 0.80) * paleDepth1 * 0.98 * frayAmt * brightEnv;
  float pComp4 = lamThread(uLam, 0.53 - selfN1 * 0.04, mix(0.004, 0.018, 1.0 - hA) * paleGrow * focalGate * endC4, fwS, edgeTear2 * 0.85, softS * 0.75) * paleDepth2 * 0.92 * smoothstep(0.20, 0.95, frayAmt) * brightEnv;
  float pStack = lamThread(uSub, 0.66, mix(0.042, 0.120, hB) * frayGate * endC3, fwSub, edgeTear2 * 0.85, softS * 0.65) * paleDepth2 * 0.88 * frayAmt * brightEnv * smoothstep(0.26, 0.68, focalRaw) * stretchFade;
  float pRibThread = lamThread(uRib, 0.28, mix(0.05, 0.14, hA) * frayGate * mix(endMain, endC1, 0.5), fwRib, microTear * 0.018, 0.02) * paleDepth2 * 0.84 * frayAmt * brightEnv * stretchFade;
  float pFineStrata = lamThread(uFine, 0.62, mix(0.045, 0.125, hA) * frayGate * endC1, fwFine, microTear * 0.018, 0.02) * paleDepth2 * 0.76 * frayAmt * mix(0.55, 1.0, brightEnv) * stretchFade;
  float pCross1 = lamThread(uLam2, 0.36, mix(0.009, 0.034, swellMod * hC) * paleGrow * subGate * endC2, fwS2, edgeTear1, softS * 0.85) * paleDepth2 * 0.82 * crossAmt * brightEnv;
  float pCross2 = lamThread(uLam2, 0.47, mix(0.006, 0.021, 1.0 - hC) * paleGrow * subGate * endC4, fwS2, edgeTear2, softS * 0.85) * paleDepth2 * 0.74 * crossAmt * frayAmt * brightEnv;

  float paleVeilA  = lamThread(uLam, 0.35, min(0.28, max(mainW, blotW * blotPeak) + 0.120) * frayGate * mix(endMain, endC3, 0.45), fwS, edgeTear1 * 0.65, 0.40);
  float paleVeilB  = lamThread(uLam, 0.78 + selfN2 * 0.04, min(0.20, altW + 0.088) * frayGate * endAlt, fwS, edgeTear2 * 0.65, 0.44) * 0.76;
  float paleVeil   = max(paleVeilA, paleVeilB) * smoothstep(0.18, 0.66, focalRaw) * brightEnv * strataMix;
  float paleSheath = max(paleVeil, lamThread(uLam2, 0.38, 0.12 * subGate * endC2, fwS2, edgeTear2 * 0.6, 0.48) * 0.68 * brightEnv * strataMix);
  matrixR = clamp(max(matrixR, mix(0.66, 0.86, paleSheath * (0.64 + 0.48 * max(ribStrata, fineStrata * 0.85))) * paleSheath + matrixR * (1.0 - paleSheath)), 0.0, 1.0);

  float paleThreads = max(max(max(pMain, pTail), max(max(pComp1, pComp2), max(pComp3, pComp4))),
                          max(max(pCross1, pCross2), max(max(pStack, pRibThread), pFineStrata))) * currentSpace;
  float paleVeilLift = paleVeil * mix(0.36, 0.76, max(ribStrata * 0.85, fineStrata));
  float pale2D      = max(wispPale2D * 0.88, chamberPale * 0.96);
  float paleDustMod = mix(0.98 + 0.04 * stoneMottle, 0.92 + 0.18 * stoneMottle + 0.12 * fineSediment, smoothstep(0.08, 0.60, uBillow));
  float paleStone   = clamp(max(max(paleThreads * paleDustMod, paleVeilLift),
                                pale2D * clamp(0.86 + 0.28 * stoneMottle + 0.20 * fineSediment, 0.52, 1.08)), 0.0, 1.0);

  // Dark layer: smooth layered valleys.
  float shadowGate = smoothstep(0.68, 0.16, macroRiver * 0.55 + mB.g * 0.45 + uBalance * 0.28 + midTear * 0.14);
  float darkSwell  = smoothstep(0.18, 0.84, (1.0 - mB.r) * 0.52 + (1.0 - mD.g) * 0.48);
  float darkVarW   = mix(0.012, 0.125, safePow(darkSwell, 1.38)) * darkShrink;
  float darkSoft   = mix(0.20, 0.54, darkSwell);

  float dRiver1  = lamThread(uLam,  0.74 + selfN1 * 0.04, darkVarW * shadowGate * currentSpace, fwS, -edgeTear1, darkSoft) * darkDepth1 * 0.88 * strataMix;
  float dRiver2  = lamThread(uLam,  0.86 - selfN2 * 0.03, mix(0.007, 0.046, safePow(1.0 - darkSwell, 1.25)) * darkShrink * shadowGate * busyScale * endC1, fwS, edgeTear2 * 0.85, darkSoft * 0.72) * darkDepth2 * mix(0.38, 1.0, frayAmt) * 0.80 * strataMix;
  float dCross   = lamThread(uLam2, 0.68, mix(0.008, 0.064, darkSwell) * darkShrink * shadowGate * busyScale, fwS2, -edgeTear1, darkSoft) * darkDepth2 * 0.72 * crossAmt * strataMix;
  float dFineStr = max(lamThread(uFine, 0.15, mix(0.04, 0.11, 1.0 - darkSwell) * shadowGate * (1.0 - quietMass * 0.65), fwFine, -microTear * 0.018, 0.02) * 0.58,
                       lamThread(uRib,  0.71, mix(0.05, 0.13, darkSwell) * shadowGate * (1.0 - quietMass * 0.50), fwRib, -microTear * 0.016, 0.02) * 0.68) * darkDepth2 * frayAmt * strataMix * currentSpace * stretchFade;
  float dContact = lamThread(uLam,  0.15, mix(0.006, 0.036, safePow(darkSwell, 1.5)) * darkShrink * focalGate * endMain * smoothstep(0.42, 0.82, 1.0 - mA.b), fwS, -edgeTear2, 0.36) * darkDepth2 * 0.54 * strataMix;

  float dPocketRim = max(max(chamberSeam1 * 1.02, chamberSeam2 * 0.90), channelRiver * 0.70);
  float dark2D     = max(wispDark2D * 0.94, dPocketRim);

  float innerL1 = lamThread(uLam,  0.12, mix(0.012, 0.052, hA * darkSwell), fwS,  edgeTear1 * 0.75, 0.38);
  float innerL2 = lamThread(uLam,  0.54, mix(0.010, 0.046, hB * (1.0 - darkSwell)), fwS, -edgeTear2 * 0.75, 0.38);
  float innerL3 = lamThread(uLam,  0.80, mix(0.014, 0.058, (1.0 - hA) * darkSwell), fwS, edgeTear1 * 0.65, 0.38);
  float innerL4 = lamThread(uLam2, 0.28, mix(0.012, 0.050, hC), fwS2, -edgeTear2 * 0.65, 0.44);
  float shadowStrata = max(max(innerL1, innerL2 * 0.90), max(innerL3 * 0.88, innerL4 * 0.78)) * (1.0 - quietMass * 0.62) * currentSpace;

  matrixR = clamp(matrixR + (1.0 - shadowStrata) * shadowGate * (1.0 - quietMass * 0.72) * 0.13, 0.0, 1.0);

  float deepStrataPool = smoothstep(0.44, 0.06, macroRiver * 0.55 + mB.g * 0.45 + uBalance * 0.28)
                       * mix(0.46, 0.84, mix(shadowStrata * 0.55 + (1.0 - bodyWave) * 0.45, 0.74 * (1.0 - bodyWave * 0.28), quietMass))
                       * 0.72 * clamp(1.0 - uBalance * 0.70, 0.35, 1.45) * mix(1.0, 0.45, uBillow);
  float calmDarkMass   = quietMass * smoothstep(0.58, 0.16, mB.g * 0.52 + mC.r * 0.48) * 0.62 * (0.84 + 0.18 * (1.0 - bodyWave)) * mix(1.0, 0.50, uBillow);
  float darkThreads    = max(max(max(dRiver1, dRiver2), max(max(dCross, dContact), dFineStr)), dark2D);
  float darkStone      = clamp(max(max(darkThreads * mix(1.0, clamp(0.88 - 0.22 * stoneMottle, 0.58, 1.06), smoothstep(0.10, 0.55, uBillow)), deepStrataPool), calmDarkMass), 0.0, 1.0);

  paleStone *= (1.0 - dContact * 0.54 - dRiver1 * 0.54 - chamberSeam1 * 0.76 - chamberSeam2 * 0.58);
  darkStone *= (1.0 - pMain * 0.80 * strataMix - pComp3 * 0.46 * strataMix - chamberPale * 0.54);

  // Rough grit only along realised contacts and torn ends.
  float contactBreak = clamp(max(max(4.0 * pMain * (1.0 - pMain), 4.0 * paleVeil * (1.0 - paleVeil)),
                                 max(4.0 * dRiver1 * (1.0 - dRiver1), tearTip * 0.70 * busyScale)), 0.0, 1.0) * strataMix;
  float breakGrit    = roughGrit * contactBreak * 0.22 * uTear;
  matrixR   = clamp(matrixR   + breakGrit, 0.0, 1.0);
  paleStone = clamp(paleStone + breakGrit * 0.90, 0.0, 1.0);
  darkStone = clamp(darkStone - breakGrit * 0.75, 0.0, 1.0);

  float sharp1 = lamThread(uLam, 0.32, max(0.003, mainW * 0.52), fwS, edgeTear1 * 0.4, 0.02) * pMain * brightEnv;
  float sharpA = lamThread(uLam, 0.78 + selfN2 * 0.04, max(0.003, altW * 0.55), fwS, edgeTear2 * 0.4, 0.02) * pAlt * brightEnv;
  float sharp2 = lamThread(uLam, 0.44 + selfN2 * 0.05, 0.007 * focalGate * endC3, fwS, edgeTear2 * 0.4, 0.02) * pComp3 * brightEnv;
  float sharp3 = lamThread(uLam, 0.18 + selfN1 * 0.04, 0.006 * frayGate * endC1, fwS, edgeTear2 * 0.4, 0.02) * pComp1 * brightEnv;
  float sharpHair = clamp(max(max(max(sharp1 * 0.90, sharpA * 0.88), sharp2 * 0.84), sharp3 * 0.72), 0.0, 1.0);

  // Fine isotropic grain only for the dusty billow stones; skipped on crisp cut strata.
  float isoMix = smoothstep(0.10, 0.55, uBillow);
  if (isoMix > 0.0) {
    vec4 nIso  = texture(uNoise, uv * (sc * 6.0)  * uAspect + uSeedOff + vec2(0.31, 0.67));
    vec4 nIso2 = texture(uNoise, uv * (sc * 14.0) * uAspect + uSeedOff + vec2(0.73, 0.19));
    float isoGrain = ((nIso.g * 0.36 + nIso2.b * 0.34 + nIso2.a * 0.30) - 0.5) * isoMix;
    matrixR   = clamp(matrixR   + isoGrain * 0.07, 0.0, 1.0);
    paleStone = clamp(paleStone + isoGrain * 0.06, 0.0, 1.0);
    darkStone = clamp(darkStone - isoGrain * 0.06, 0.0, 1.0);
  }

  pc_fragColor = vec4(matrixR, paleStone * uSwirl, darkStone * uSwirl, sharpHair * uSwirl);
}
`;

/** OKLab colour conversions and safePow shared by veined and swirl marble passes. */
export const OKLAB_LIB = /* glsl */ `
float safePow(float x, float e) { return x > 0.0 ? pow(x, e) : 0.0; }

vec3 linToOklab(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  vec3 r = vec3(safePow(l, 1.0 / 3.0), safePow(m, 1.0 / 3.0), safePow(s, 1.0 / 3.0));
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
`;

/**
 * The grade, for swirl marble passes (requires OKLAB_LIB): the mineral map m (RGBA as above) to linear
 * colour through an N-stop OKLab ramp (uStops pre-converted to OKLab on the CPU). Low-contrast deep↔mid
 * folds from R and B, pale lift from G and A, then a C¹ roll-off at both ends so threads sparkle without
 * clipping flat. shift: a per-piece lift of the whole ramp; drift: a slow −0.5–0.5 noise for a faint hue wander.
 */
export const SWIRL_GRADE = /* glsl */ `
uniform vec3 uStops[8];    // OKLab, darkest first (pre-converted on CPU)
uniform float uStopPos[8]; // rising, 0–1
uniform int uStopCount;

vec3 swirlRampLab(float t) {
  int n = clamp(uStopCount, 2, 8);
  if (t <= uStopPos[0]) return uStops[0];
  int i0 = 0;
  for (int i = 0; i < 7; i++) if (i < n - 1 && t >= uStopPos[i]) i0 = i;
  if (i0 >= n - 1) return uStops[n - 1];
  int i1 = i0 + 1;
  float f = clamp((t - uStopPos[i0]) / max(1e-4, uStopPos[i1] - uStopPos[i0]), 0.0, 1.0);
  f = mix(f, f * f * (3.0 - 2.0 * f), 0.35);
  return mix(uStops[i0], uStops[i1], f);
}
float softRoll01(float x) {
  if (x > 0.84) { float d = x - 0.84; return 0.84 + 0.16 * (d / (d + 0.16)); }
  if (x < 0.16) { float d = 0.16 - x; return 0.16 - 0.16 * (d / (d + 0.16)); }
  return x;
}
vec3 swirlGrade(vec4 m, float drift, float cloud, float contrast, float shift) {
  const float billow = ${SWIRL_LOCKED.billow.toFixed(2)};
  float midBase  = 0.44 + (m.r - 0.5) * (0.48 + 0.16 * cloud);
  float darkPull = safePow(m.b, 1.06) * mix(0.32, 0.52, contrast);
  float paleLift = safePow(m.g, mix(1.02, 1.00, billow)) * mix(0.38, 0.58, contrast);
  float hairLift = m.a * mix(0.08, 0.22, contrast);
  float t = softRoll01(0.46 + shift + (midBase - darkPull + paleLift + hairLift - 0.46) * mix(0.84, 1.10, contrast));
  vec3 lab = swirlRampLab(t);
  float hue = drift * 0.022 * cloud;
  lab.y += hue * 0.6;
  lab.z -= hue;
  return oklabToLin(lab);
}
`;

function linearToOklab(c: [number, number, number]): [number, number, number] {
  const l = Math.cbrt(Math.max(0, 0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]));
  const m = Math.cbrt(Math.max(0, 0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]));
  const s = Math.cbrt(Math.max(0, 0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]));
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

/** Uniform values for one swirl material's grade: stops pre-converted to OKLab, positions even. */
export function gradeStops(stops: string[], lin: (hex: string) => [number, number, number]): { cols: number[]; pos: number[]; n: number } {
  const n = Math.min(8, Math.max(2, stops.length));
  const cols = new Array<number>(24).fill(0), pos = new Array<number>(8).fill(1);
  for (let i = 0; i < n; i++) { cols.splice(3 * i, 3, ...linearToOklab(lin(stops[i]))); pos[i] = i / (n - 1); }
  return { cols, pos, n };
}
