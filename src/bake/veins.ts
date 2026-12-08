// The vein network of a veined marble (plan 4a §5.3): seeded, grown on a periodic virtual slab, in mm.
// Pure ES2022; no Math.random.
//
// Three tiers:
// - 0, main veins: a few long meandering curves along +x, width varying slowly along the vein.
// - 1, branches: fork off main veins at 15–60° and taper out.
// - 2, hairlines: short, thin, many; half follow a main vein, half lie in busy ground.
// With breccia, each main vein also gets siblings (tier 1): partial copies running beside it at a
// wandering offset, so veins come in braided bundles, and the hairlines multiply.
// A periodic low-frequency density field over the slab places all three, so the slab has calm and
// busy regions (spec §5.1). Every vein and every candidate branch draws from its own PRNG stream,
// so raising `veins` or `branching` adds veins and leaves the existing ones where they were.

import type { VeinParams } from '../editor/material';
import { mulberry32 } from '../kernel/fuzz';

export interface Vein { tier: 0 | 1 | 2; pts: Float64Array } // 4 per vertex: x, y, widthMm, intensity 0–1; unwrapped slab mm
export interface VeinNetwork { slabMm: [number, number]; veins: Vein[] }

const SLAB_MM: [number, number] = [3200, 1600];
/** Vein counts are per real slab's area, so a smaller or larger torus keeps the density. */
const SLAB_AREA = SLAB_MM[0] * SLAB_MM[1];

/** Per axis, the smallest whole multiple of the texture extent that is at least a real slab's size. */
export function slabSize(extentMm: [number, number]): [number, number] {
  return [0, 1].map(i => Math.max(1, Math.ceil(SLAB_MM[i] / extentMm[i] - 1e-9)) * extentMm[i]) as [number, number];
}

/** A uint32 hash of a few integers (murmur3 finaliser per word). */
export function hash32(...xs: number[]): number {
  let h = 0x9e3779b9;
  for (const x of xs) {
    let k = Math.imul(x | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    h ^= Math.imul(k, 0x1b873593);
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const smooth = (t: number): number => t * t * (3 - 2 * t);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Value noise in 0–1 on a gx × gy lattice that wraps over the slab. */
function periodicNoise(seed: number, slab: [number, number], gx: number, gy: number): (x: number, y: number) => number {
  const v = new Float64Array(gx * gy);
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) v[j * gx + i] = hash32(seed, i, j) / 4294967296;
  return (x, y) => {
    const u = ((x / slab[0]) % 1 + 1) % 1 * gx, w = ((y / slab[1]) % 1 + 1) % 1 * gy;
    const i = Math.floor(u), j = Math.floor(w), fu = smooth(u - i), fw = smooth(w - j);
    const i1 = (i + 1) % gx, j1 = (j + 1) % gy;
    const a = v[j * gx + i] + (v[j * gx + i1] - v[j * gx + i]) * fu;
    const b = v[j1 * gx + i] + (v[j1 * gx + i1] - v[j1 * gx + i]) * fu;
    return a + (b - a) * fw;
  };
}

/** Smooth 1D value noise along a curve, 0–1. */
function noise1(seed: number): (s: number) => number {
  return s => {
    const i = Math.floor(s), f = smooth(s - i);
    const a = hash32(seed, i) / 4294967296, b = hash32(seed, i + 1) / 4294967296;
    return a + (b - a) * f;
  };
}

const STEP_MM = 12;
const MAX_MAIN = 14;
const MAX_HAIR = 360;

interface Walk { x: number; y: number; heading: number; lengthMm: number; step: number; wander: number; turn: number }

/** A meandering walk: the heading drifts back toward its start, never turning more than `turn` per step. */
function walk(rng: () => number, w: Walk, width: (s: number, t: number) => number, intensity: (x: number, y: number, t: number) => number): Float64Array {
  const n = Math.max(2, Math.ceil(w.lengthMm / w.step) + 1);
  const out = new Float64Array(4 * n);
  let { x, y } = w, h = w.heading, dh = 0;
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1);
    out[4 * k] = x; out[4 * k + 1] = y; out[4 * k + 2] = width(k * w.step, t); out[4 * k + 3] = intensity(x, y, t);
    dh = clamp(0.7 * dh + (rng() - 0.5) * w.wander - 0.04 * (h - w.heading), -w.turn, w.turn);
    h += dh;
    x += Math.cos(h) * w.step; y += Math.sin(h) * w.step;
  }
  return out;
}

const taper = (t: number, a: number, b: number): number => smooth(clamp(t / a, 0, 1)) * smooth(clamp((1 - t) / b, 0, 1));

export function growVeins(p: VeinParams, slabMm: [number, number]): VeinNetwork {
  const [W, H] = slabMm;
  const seed = p.seed >>> 0;
  const density = periodicNoise(hash32(seed, 101), slabMm, Math.max(2, Math.round(W / 800)), Math.max(2, Math.round(H / 800)));
  const busy = (x: number, y: number): number => smooth(clamp((density(x, y) - 0.25) / 0.5, 0, 1));
  const veins: Vein[] = [];
  const mains: Float64Array[] = [];

  // Main veins: start points drawn where the slab is busy.
  const area = (W * H) / SLAB_AREA;
  const nMain = Math.round(Math.pow(p.veins, 1.15) * MAX_MAIN * area);
  for (let i = 0; i < nMain; i++) {
    const rng = mulberry32(hash32(seed, 0, i));
    let x = rng() * W, y = rng() * H;
    for (let tries = 0; tries < 8 && rng() > 0.15 + 0.85 * busy(x, y); tries++) { x = rng() * W; y = rng() * H; }
    const wn = noise1(hash32(seed, 10, i));
    const pinch = noise1(hash32(seed, 11, i));
    const lengthMm = Math.min(W, SLAB_MM[0]) * (0.55 + 0.7 * rng());
    const heading = (rng() - 0.5) * 0.5;
    const pts = walk(rng, { x, y, heading, lengthMm, step: STEP_MM, wander: 0.11, turn: 0.08 },
      (s, t) => p.widthMm * (0.45 + 0.9 * wn(s / 260)) * (0.55 + 0.45 * smooth(clamp(pinch(s / 90) * 1.6, 0, 1))) * (0.25 + 0.75 * taper(t, 0.08, 0.08)),
      (px, py, t) => (0.35 + 0.65 * busy(px, py)) * (0.3 + 0.7 * taper(t, 0.05, 0.05)));
    veins.push({ tier: 0, pts });
    mains.push(pts);
  }

  // Branches: a candidate every 60 mm along each main vein, kept with a chance that rises with branching and busyness.
  mains.forEach((m, i) => {
    const n = m.length / 4;
    for (let k = 4, c = 0; k < n - 4; k += Math.round(60 / STEP_MM), c++) {
      const rng = mulberry32(hash32(seed, 1, i, c));
      const u = rng();
      const x = m[4 * k], y = m[4 * k + 1];
      if (u >= p.branching * 0.5 * (0.2 + 0.8 * busy(x, y))) continue;
      const hx = m[4 * k + 4] - x, hy = m[4 * k + 5] - y;
      const side = rng() < 0.5 ? -1 : 1;
      const heading = Math.atan2(hy, hx) + side * (15 + 45 * rng()) * Math.PI / 180;
      const w0 = m[4 * k + 2] * (0.35 + 0.25 * rng());
      const lengthMm = 60 + 340 * rng() * (0.5 + p.branching);
      const i0 = m[4 * k + 3];
      veins.push({ tier: 1, pts: walk(rng, { x, y, heading, lengthMm, step: STEP_MM / 2, wander: 0.18, turn: 0.1 },
        (_s, t) => w0 * (1 - 0.85 * t), (_x, _y, t) => i0 * (0.4 + 0.6 * (1 - t))) });
    }
  });

  // Siblings: up to 2 per main vein with breccia 1, each along 30–80% of it at 10–50 mm to one side.
  const nSib = p.breccia * 2;
  mains.forEach((m, i) => {
    const n = m.length / 4;
    for (let c = 0; c < Math.ceil(nSib); c++) {
      const rng = mulberry32(hash32(seed, 3, i, c));
      if (rng() >= nSib - c) continue;
      const span = Math.max(3, Math.round(n * (0.3 + 0.5 * rng())));
      const k0 = Math.floor(rng() * Math.max(1, n - span));
      const side = rng() < 0.5 ? -1 : 1;
      const off = noise1(hash32(seed, 12, i, c));
      const wf = 0.35 + 0.45 * rng();
      const pts = new Float64Array(4 * span);
      for (let j = 0; j < span; j++) {
        const k = Math.min(n - 2, k0 + j);
        const hx = m[4 * k + 4] - m[4 * k], hy = m[4 * k + 5] - m[4 * k + 1], hl = Math.hypot(hx, hy) || 1;
        const t = j / (span - 1);
        const o = side * (10 + 40 * off(j * STEP_MM / 150));
        pts[4 * j] = m[4 * k] - hy / hl * o; pts[4 * j + 1] = m[4 * k + 1] + hx / hl * o;
        pts[4 * j + 2] = m[4 * k + 2] * wf * (0.3 + 0.7 * taper(t, 0.15, 0.15));
        pts[4 * j + 3] = m[4 * k + 3] * 0.85 * taper(t, 0.1, 0.1);
      }
      veins.push({ tier: 1, pts });
    }
  });

  // Hairlines: half beside a main vein and roughly along it, half in busy ground.
  const nHair = Math.floor(Math.pow(p.branching, 1.3) * (1 + p.breccia) * MAX_HAIR * area);
  const hairW = Math.min(0.15 + 0.06 * p.widthMm, 0.6);
  for (let i = 0; i < nHair; i++) {
    const rng = mulberry32(hash32(seed, 2, i));
    let x: number, y: number, heading: number;
    if (mains.length > 0 && rng() < 0.5) {
      const m = mains[Math.floor(rng() * mains.length)];
      const k = Math.floor(rng() * (m.length / 4 - 1));
      const off = (rng() - 0.5) * 40;
      const hx = m[4 * k + 4] - m[4 * k], hy = m[4 * k + 5] - m[4 * k + 1], hl = Math.hypot(hx, hy) || 1;
      x = m[4 * k] - hy / hl * off; y = m[4 * k + 1] + hx / hl * off;
      heading = Math.atan2(hy, hx) + (rng() - 0.5) * 0.7;
    } else {
      x = rng() * W; y = rng() * H;
      if (rng() > busy(x, y)) continue;
      heading = (rng() - 0.5) * 2.4;
    }
    const lengthMm = 25 + 200 * rng() * rng();
    const w0 = hairW * (0.6 + 0.8 * rng());
    const i0 = 0.45 + 0.55 * rng();
    veins.push({ tier: 2, pts: walk(rng, { x, y, heading, lengthMm, step: 6, wander: 0.35, turn: 0.2 },
      (_s, t) => w0 * (0.3 + 0.7 * taper(t, 0.2, 0.3)), (_x, _y, t) => i0 * taper(t, 0.15, 0.25)) });
  }
  return { slabMm: [W, H], veins };
}
