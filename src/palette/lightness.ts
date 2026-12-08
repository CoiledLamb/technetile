// Lightness bands solved against the carve's adjacency (spec §5.2). Pure.
import { BANDS, MID_BANDS } from './types';
import type { Band, Gap, OKLCH, PlacementInfo, Range, Resolved, SlotInfo } from './types';
import { deltaE } from './colour';

const REPAIR_PASSES = 4;

/**
 * Role-aware (Gemini review, 2026-12-08): a pair touching the ground needs minDL; two body pieces
 * need only bodyDL, and may instead differ by hue/chroma (findGaps' colour check). Without a ground
 * id every pair is treated as touching the ground (the old behaviour).
 */
export function effectiveMinDL(a: SlotInfo, b: SlotInfo, r: Resolved, ground?: string): number {
  const small = (s: SlotInfo) => s.pieceSize > 0 && s.pieceSize < r.smallPiece.belowMm;
  const base = ground !== undefined && a.id !== ground && b.id !== ground ? r.bodyDL : r.minDL;
  return small(a) && small(b) ? base * r.smallPiece.factor : base;
}

export function listedBands(r: Resolved): Band[] { return BANDS.filter(b => r.bands[b]); }
const centre = (r: Resolved, b: Band) => (r.bands[b]![0] + r.bands[b]![1]) / 2;
export function nearestBand(r: Resolved, L: number): Band {
  let best = listedBands(r)[0], d = Infinity;
  for (const b of listedBands(r)) {
    const [lo, hi] = r.bands[b]!, dist = L < lo ? lo - L : L > hi ? L - hi : 0;
    if (dist < d) { d = dist; best = b; }
  }
  return best;
}

export function findGaps(p: PlacementInfo, L: Record<string, number>, r: Resolved, ground?: string, colours?: Record<string, OKLCH>): Gap[] {
  const slot = new Map(p.slots.map(s => [s.id, s]));
  const out: Gap[] = [];
  for (const e of p.adjacency) {
    const a = slot.get(e.a), b = slot.get(e.b);
    if (!a || !b || a.role === 'separator' || b.role === 'separator') continue;
    if (L[e.a] === undefined || L[e.b] === undefined) continue;
    const required = effectiveMinDL(a, b, r, ground), dL = Math.abs(L[e.a] - L[e.b]);
    const body = ground !== undefined && e.a !== ground && e.b !== ground;
    if (dL < required - 1e-12 && body && colours?.[e.a] && colours[e.b] && deltaE(colours[e.a], colours[e.b]) >= r.bodyDE) continue;
    if (dL < required - 1e-12) out.push({ a: e.a, b: e.b, dL, required, edge: e.length });
  }
  return out.sort((x, y) => y.edge - x.edge);
}

/**
 * Band and L per slot. Ground takes the rule's ground band; accents (id → their L interval) are
 * placed next, at the L in their interval farthest from already-placed neighbours.
 * Others, largest area first, take the allowed band that leaves the least shared-edge length too
 * close to already-placed neighbours; ties → fewest slots in the band → seeded. Then L is uniform in
 * the band, and a repair pass pushes failing pairs apart inside their bands (locked slots never move).
 */
export function assignLightness(
  p: PlacementInfo, r: Resolved, ground: string, accents: Map<string, Range>, locked: Record<string, OKLCH>, rng: () => number,
): Record<string, { band: Band; L: number }> {
  const out: Record<string, { band: Band; L: number }> = {};
  const slot = new Map(p.slots.map(s => [s.id, s]));
  const nbrs = new Map<string, { id: string; length: number }[]>();
  for (const e of p.adjacency) {
    (nbrs.get(e.a) ?? nbrs.set(e.a, []).get(e.a)!).push({ id: e.b, length: e.length });
    (nbrs.get(e.b) ?? nbrs.set(e.b, []).get(e.b)!).push({ id: e.a, length: e.length });
  }
  const bands = listedBands(r);
  const count = new Map<Band, number>();
  const place = (id: string, band: Band, L: number) => { out[id] = { band, L }; count.set(band, (count.get(band) ?? 0) + 1); };
  const inBand = (b: Band) => r.bands[b]![0] + rng() * (r.bands[b]![1] - r.bands[b]![0]);

  for (const [id, c] of Object.entries(locked)) if (slot.has(id)) place(id, nearestBand(r, c.L), c.L);
  if (!out[ground] && slot.has(ground)) place(ground, r.groundBand, inBand(r.groundBand));

  // Grout is an offset from the ground (Gemini review): darker on light grounds, lighter on dark
  // ones, or the rule's separatorDL. 'dark' uses the darkest band unless the ground is already in it.
  // 'none' used to drop grout into a random band; it now behaves like 'ground-like'.
  const darkest = bands[bands.length - 1];
  for (const s of p.slots) if (s.role === 'separator' && !out[s.id]) {
    const gL = out[ground]?.L ?? centre(r, r.groundBand);
    let L: number;
    if (r.separatorDL !== undefined) L = gL + r.separatorDL;
    else if (r.separator === 'dark' && (out[ground]?.band ?? r.groundBand) !== darkest) L = inBand(darkest);
    else L = gL >= 0.5 ? gL - (0.1 + rng() * 0.06) : gL + (0.12 + rng() * 0.06);
    L = Math.min(0.95, Math.max(0.22, L));
    out[s.id] = { band: nearestBand(r, L), L };
  }

  const iv = new Map<string, Range>();
  for (const [id, range] of accents) {
    if (out[id] || !slot.has(id)) continue;
    const placed = (nbrs.get(id) ?? []).map(n => out[n.id]?.L).filter((v): v is number => v !== undefined);
    let L = range[0] + rng() * (range[1] - range[0]), bestD = -1;
    if (placed.length) for (let i = 0; i <= 16; i++) {
      const c = range[0] + (range[1] - range[0]) * i / 16, d = Math.min(...placed.map(v => Math.abs(v - c)));
      if (d > bestD) { bestD = d; L = c; }
    }
    out[id] = { band: nearestBand(r, L), L }; iv.set(id, range);
  }

  const order = p.slots.filter(s => !out[s.id]).sort((a, b) => b.area - a.area);
  const midsUsed = () => MID_BANDS.reduce((n, b) => n + (count.get(b) ?? 0), 0);
  for (const s of order) {
    const allowed = bands.filter(b => {
      if (MID_BANDS.includes(b) && midsUsed() >= r.midsMax) return false;
      const cap = r.caps[b];
      return cap === undefined || (count.get(b) ?? 0) < cap;
    });
    const cands = allowed.length ? allowed : bands;
    let best: Band[] = [], bestScore = Infinity, bestCount = Infinity;
    for (const b of cands) {
      let score = 0;
      for (const n of nbrs.get(s.id) ?? []) {
        const o = out[n.id], ns = slot.get(n.id);
        if (!o || !ns || ns.role === 'separator') continue;
        if (Math.abs(centre(r, b) - o.L) < effectiveMinDL(s, ns, r, ground)) score += n.length;
      }
      const c = count.get(b) ?? 0;
      if (score < bestScore || (score === bestScore && c < bestCount)) { best = [b]; bestScore = score; bestCount = c; }
      else if (score === bestScore && c === bestCount) best.push(b);
    }
    const b = best[Math.floor(rng() * best.length)];
    place(s.id, b, inBand(b));
  }

  // repair: push failing pairs apart inside their bands, longest edge first
  const fixed = new Set(Object.keys(locked));
  for (let pass = 0; pass < REPAIR_PASSES; pass++) {
    const gaps = findGaps(p, Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.L])), r, ground);
    if (!gaps.length) break;
    for (const g of gaps) {
      const A = out[g.a], B = out[g.b];
      const short = g.required - Math.abs(A.L - B.L);
      if (short <= 0) continue;
      const aUp = A.L > B.L || (A.L === B.L && g.a < g.b);
      const [up, down] = aUp ? [g.a, g.b] : [g.b, g.a];
      const mu = fixed.has(up) ? 0 : fixed.has(down) ? short : short / 2;
      const md = short - mu;
      const clampTo = (id: string, L: number) => { const [lo, hi] = iv.get(id) ?? r.bands[out[id].band]!; return Math.min(hi, Math.max(lo, L)); };
      if (!fixed.has(up)) out[up].L = clampTo(up, out[up].L + mu);
      if (!fixed.has(down)) out[down].L = clampTo(down, out[down].L - md);
    }
  }
  return out;
}
