// Chroma budget and the optional scarcity accent (spec §5.5). Pure.
import type { Band, PlacementInfo, Range, Resolved } from './types';

/** L intervals for a band a rule-set doesn't list (used for accents only). Tunable. */
export const BAND_DEFAULTS: Record<Band, Range> = {
  'very-light': [0.9, 0.94], light: [0.84, 0.9], 'mid-light': [0.7, 0.78], mid: [0.58, 0.66], 'mid-dark': [0.46, 0.54], dark: [0.32, 0.4],
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function pickAccents(p: PlacementInfo, r: Resolved, ground: string, accentOn: boolean, locked: Set<string>, rng: () => number): { accents: string[]; note?: string } {
  if (!accentOn || r.accentCount[1] <= 0) return { accents: [] };
  const nonGround = p.slots.filter(s => s.id !== ground && s.role !== 'separator');
  if (nonGround.length < 2) return { accents: [], note: 'too few slots for an accent' };
  const [lo, hi] = r.accentCount;
  const n = Math.min(lo + Math.floor(rng() * (hi - lo + 1)), nonGround.length - 1);
  // A locked slot can stay the accent (it keeps its colour), so locking the accent keeps the role.
  void locked;
  const pool = nonGround.map((s, i) => ({ s, i })).sort((a, b) => a.s.area - b.s.area || a.i - b.i);
  return { accents: pool.slice(0, n).map(x => x.s.id) };
}

export function accentInterval(r: Resolved): Range {
  const b = r.accentBand ?? 'mid-light';
  return r.bands[b] ?? BAND_DEFAULTS[b];
}

/** The L in the accent band with the largest minimum ΔL to its placed neighbours (17 candidates + jitter). */
export function accentLightness(p: PlacementInfo, r: Resolved, accent: string, placedL: Record<string, number>, rng: () => number): number {
  const [lo, hi] = accentInterval(r);
  const nb = p.adjacency.filter(e => e.a === accent || e.b === accent).map(e => placedL[e.a === accent ? e.b : e.a]).filter(v => v !== undefined);
  const jitter = (rng() - 0.5) * (hi - lo) / 16;
  let best = lo + rng() * (hi - lo), bestD = -1;
  if (!nb.length) return best;
  for (let i = 0; i <= 16; i++) {
    const L = Math.min(hi, Math.max(lo, lo + (hi - lo) * i / 16 + jitter));
    const d = Math.min(...nb.map(v => Math.abs(v - L)));
    if (d > bestD) { bestD = d; best = L; }
  }
  return best;
}

export function assignChroma(slots: string[], r: Resolved, ground: string, accents: string[], loudness: number, rng: () => number): Record<string, number> {
  const out: Record<string, number> = {};
  const acc = new Set(accents), loud = Math.min(1, Math.max(0, loudness));
  for (const id of slots) {
    const range = id === ground ? r.groundChroma : r.body;
    const v = lerp(range[0], range[1], rng());
    out[id] = acc.has(id) ? lerp(r.accentChroma[0], r.accentChroma[1], loud) : v;
  }
  return out;
}
