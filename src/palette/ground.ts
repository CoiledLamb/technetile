// The ground slot (spec §5.1). Pure.
import type { PlacementInfo } from './types';

/** Largest area among non-separators; ties → longer total shared edge → earlier slot. */
export function pickGround(p: PlacementInfo, locked: Set<string>, lockedGround?: string): string {
  if (lockedGround !== undefined) return lockedGround;
  const edge = new Map<string, number>();
  for (const e of p.adjacency) { edge.set(e.a, (edge.get(e.a) ?? 0) + e.length); edge.set(e.b, (edge.get(e.b) ?? 0) + e.length); }
  const pool = p.slots.filter(s => s.role !== 'separator');
  const unlocked = pool.filter(s => !locked.has(s.id));
  const cands = unlocked.length ? unlocked : pool;
  if (!cands.length) return p.slots[0]?.id ?? '';
  let best = cands[0];
  for (const s of cands.slice(1)) {
    if (s.area > best.area || (s.area === best.area && (edge.get(s.id) ?? 0) > (edge.get(best.id) ?? 0))) best = s;
  }
  return best.id;
}
