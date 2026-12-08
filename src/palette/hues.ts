// Hue families, spacing modes and hue growth (spec §5.3, §5.4). Pure. Angles in degrees.
import type { Range, Resolved } from './types';

export const mod360 = (h: number) => ((h % 360) + 360) % 360;
export const circDist = (a: number, b: number) => { const d = Math.abs(mod360(a) - mod360(b)); return Math.min(d, 360 - d); };
const uni = (rng: () => number, lo: number, hi: number) => lo + rng() * (hi - lo);
const inRange = (h: number, r?: Range) => {
  if (!r) return true;
  const x = mod360(h);
  return r[0] <= r[1] ? x >= r[0] && x <= r[1] : x >= r[0] || x <= r[1];
};
const GROWTH_SPAN = 140; // near families stay within this arc, so only the far family is ≥ 150° away

export function familyCount(r: Resolved, nonGroundSlots: number, override: number | undefined, rng: () => number): number {
  const [lo, hi] = r.families;
  const k = override !== undefined && Number.isFinite(override)
    ? Math.min(r.familiesLoose[1], Math.max(r.familiesLoose[0], Math.round(override)))
    : lo + Math.floor(rng() * (hi - lo + 1));
  return Math.max(1, Math.min(k, Math.max(1, nonGroundSlots)));
}

/**
 * `existing` (locked hues) come first and count as placed families. With growth on, near families
 * form a chain (each 30–70° from one already placed, the whole set within 140°); `opposed`/`split`
 * add their far family only when k is the rule-set's maximum, as the last entry. With growth off,
 * the spacing mode places families freely. `hueRange` keeps every non-far family inside it.
 */
export function familyCentres(k: number, r: Resolved, growth: boolean, existing: number[], rng: () => number): number[] {
  const out = existing.map(mod360);
  const range = r.hueRange;
  const sample = (f: () => number) => { for (let i = 0; i < 64; i++) { const h = mod360(f()); if (inRange(h, range)) return h; } return clampInto(mod360(f()), range); };
  if (!out.length && k > 0) out.push(sample(() => range ? uni(rng, range[0], range[0] <= range[1] ? range[1] : range[1] + 360) : rng() * 360));
  if (out.length >= k) return out.slice(0, Math.max(k, existing.length));
  const anchor = out[0];
  const wantsFar = (r.spacing === 'opposed' || r.spacing === 'split') && k >= r.families[1] && k >= 2;
  const farCap = r.caps.farFamily ?? Infinity;
  const isFar = (h: number) => circDist(h, anchor) >= 150;
  const farCount = () => out.filter(isFar).length;
  const MIN_APART = 20;
  const nearTarget = wantsFar ? k - 1 : k;

  if (growth) {
    // offsets relative to the anchor, unwrapped
    const rel = out.map(h => { let d = mod360(h - anchor); if (d > 180) d -= 360; return d; });
    // Reference pilot (spec §14): second families often sit far from the first. Drawn only when
    // farSecond > 0, so rule-sets without it roll exactly as before. The far cap still applies.
    if (r.farSecond > 0 && out.length === 1 && nearTarget >= 2 && rng() < r.farSecond) {
      const lo = 100, hi = farCount() < farCap ? 180 : 145;
      let h = NaN;
      for (let t = 0; t < 64; t++) { const c = mod360(anchor + (rng() < 0.5 ? -1 : 1) * uni(rng, lo, hi)); if (inRange(c, range) && circDist(c, anchor) >= lo) { h = c; break; } }
      if (Number.isFinite(h)) { rel.push(((mod360(h - anchor) + 180) % 360) - 180); out.push(h); }
    }
    while (out.length < nearTarget) {
      const lo = Math.min(...rel), hi = Math.max(...rel), span = hi - lo;
      const room = GROWTH_SPAN - span;
      let off: number;
      if (room >= 30) {
        const d = uni(rng, 30, Math.min(70, room));
        off = rng() < 0.5 ? lo - d : hi + d;
      } else {
        const s = [...rel].sort((a, b) => a - b); let gi = 0, gw = -1;
        for (let i = 0; i + 1 < s.length; i++) if (s[i + 1] - s[i] > gw) { gw = s[i + 1] - s[i]; gi = i; }
        off = (s[gi] + s[gi + 1]) / 2;
      }
      const h = range && !inRange(anchor + off, range) ? sample(() => anchor + (rng() < 0.5 ? -1 : 1) * uni(rng, 30, 70)) : mod360(anchor + off);
      rel.push(((mod360(h - anchor) + 180) % 360) - 180); out.push(h);
    }
  } else {
    while (out.length < nearTarget) {
      const i = out.length, prev = out[i - 1];
      // a proposal must not repeat a family (≥ 20° from every centre) and must respect the far cap
      const ok = (h: number) => out.every(o => circDist(o, h) >= MIN_APART) && (!isFar(h) || farCount() < farCap - (wantsFar ? 1 : 0));
      let h = NaN;
      for (let t = 0; t < 64 && !(Number.isFinite(h) && ok(h)); t++) h = proposeFree(i, prev);
      if (!ok(h)) { // fall back to the nearest free spot within the near arc
        let best = h, bd = -1;
        for (let a = -140; a <= 140; a += 5) { const c = mod360(anchor + a), d = Math.min(...out.map(o => circDist(o, c))); if (d > bd && inRange(c, range)) { bd = d; best = c; } }
        h = best;
      }
      out.push(mod360(h));
    }
  }
  if (wantsFar && out.length < k && farCount() < farCap) {
    const farOne = () => mod360(r.spacing === 'opposed' ? anchor + 180 + uni(rng, -10, 10) : anchor + 180 + (rng() < 0.5 ? -1 : 1) * uni(rng, 15, 30));
    let best = farOne(), bd = Math.min(...out.map(o => circDist(o, best)));
    for (let t = 0; t < 32 && bd < MIN_APART; t++) { const c = farOne(), d = Math.min(...out.map(o => circDist(o, c))); if (d > bd) { bd = d; best = c; } }
    out.push(best);
  } else if (out.length < k) {
    for (let t = 0; out.length < k && t < 256; t++) { const c = mod360(anchor + (rng() < 0.5 ? -1 : 1) * uni(rng, 30, 140)); if (out.every(o => circDist(o, c) >= MIN_APART) || t > 200) out.push(c); }
  }
  return out;

  function proposeFree(i: number, prev: number): number {
      let h: number;
      switch (r.spacing) {
        case 'analogous': h = sample(() => prev + uni(rng, 30, 60)); break;
        case 'opposed': h = sample(() => (i % 2 ? anchor + 180 : anchor) + (rng() < 0.5 ? -1 : 1) * uni(rng, 15, 30)); break;
        case 'split': h = sample(() => i <= 2 ? anchor + 180 + (i === 1 ? 1 : -1) * uni(rng, 15, 30) : prev + uni(rng, 30, 60)); break;
        default: {
          let best = rng() * 360, bestMin = -1;
          for (let t = 0; t < 200; t++) {
            const c = sample(() => rng() * 360), m = Math.min(...out.map(o => circDist(o, c)));
            if (m >= 40) { best = c; bestMin = m; break; }
            if (m > bestMin) { best = c; bestMin = m; }
          }
          h = best;
        }
      }
      return h;
  }
}

function clampInto(h: number, r?: Range): number {
  if (!r || inRange(h, r)) return h;
  return circDist(h, r[0]) <= circDist(h, r[1]) ? r[0] : r[1];
}

/** Larger slots first (caller orders them); round-robin over families from a seeded start. */
export function assignHues(slotsBySize: string[], centres: number[], width: number, rng: () => number): Record<string, { family: number; hue: number }> {
  const out: Record<string, { family: number; hue: number }> = {};
  if (!centres.length) return out;
  const start = Math.floor(rng() * centres.length);
  slotsBySize.forEach((id, i) => {
    const family = (start + i) % centres.length;
    out[id] = { family, hue: mod360(centres[family] + uni(rng, -width, width)) };
  });
  return out;
}
