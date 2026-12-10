// Distinctness: no two non-separator slots closer than minDE (spec §5.9). Pure.
import { deltaE } from './colour';
import type { OKLCH, Range } from './types';

export interface SlotLimits { L: Range; C: Range; hueCentre: number; width: number }

/**
 * For each pair closer than minDE (in slot order), move the later unlocked slot: first by hue inside
 * its family width, then by chroma inside its range, then by L inside its band, taking the first
 * candidate that clears minDE against every other slot (else the one with the largest minimum).
 */
export function enforceMinDE(colours: Record<string, OKLCH>, minDE: number, limits: Record<string, SlotLimits>, locked: Set<string>): { colours: Record<string, OKLCH>; notes: string[] } {
  const out: Record<string, OKLCH> = { ...colours };
  const ids = Object.keys(out).filter(id => limits[id]);
  const minTo = (id: string, c: OKLCH) => Math.min(Infinity, ...ids.filter(o => o !== id).map(o => deltaE(c, out[o])));
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j];
      if (deltaE(out[a], out[b]) >= minDE) continue;
      const mover = !locked.has(b) ? b : !locked.has(a) ? a : undefined;
      if (!mover) continue;
      const c = out[mover], lim = limits[mover];
      const groups: OKLCH[][] = [
        [-1, -0.5, 0.5, 1].map(f => ({ ...c, h: (lim.hueCentre + f * lim.width + 360) % 360 })),
        [lim.C[0], lim.C[1]].map(C => ({ ...c, C })),
        [lim.L[0], lim.L[1], (lim.L[0] + lim.L[1]) / 2].map(L => ({ ...c, L })),
      ];
      let best = c, bestD = minTo(mover, c);
      for (const g of groups) {
        for (const cand of g) { const d = minTo(mover, cand); if (d > bestD) { bestD = d; best = cand; } }
        if (bestD >= minDE) break;
      }
      if (best !== c) { out[mover] = best; changed = true; }
    }
    if (!changed) break;
  }
  const notes: string[] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
    if (deltaE(out[ids[i]], out[ids[j]]) < minDE) notes.push(`slots ${ids[i]} and ${ids[j]} are closer than the minimum difference`);
  return { colours: out, notes };
}
