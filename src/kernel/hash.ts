// Canonical variety hash (spec §7.5): the arrangement's shape up to its symmetry group and scale.
//
// One tuple per face class: (members per fundamental cell of Λ, area / FA rounded to 4 places,
// perimeter² / area rounded to 3, hole count, number of wraps, boundary degrees). The tuples are
// sorted, (rotationOrder, reflection) is appended, and the JSON is FNV-1a hashed to 8 hex digits.
// Collisions can only merge distinct structures (undercount), never split one.
//
// A wrapping torus face on a period larger than the pattern's own is faceFold[f] copies of the
// pattern's strip (or sheet), so its area, perimeter, holes and corners are divided by the fold
// and its member count multiplied by it. For faces that don't wrap the fold is 1 and the tuple is
// exactly the one above. This keeps planks and holed planks independent of the repeat.

import type { Classified } from './classes';
import type { Torus } from './torus';

/**
 * Rounding biased by HALF_BIAS units of the last place: ratios of exact areas are often exact
 * halves there (dyadic snaps: 31/32 = 0.96875), where float noise of ±1e-15 would otherwise pick
 * either side for two copies of one structure.
 */
const HALF_BIAS = 1e-6;
const round = (x: number, places: number): number => { const k = 10 ** places; return Math.round(x * k + HALF_BIAS) / k + 0; };

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** The whole-number fold, or 1 when q is not a whole number (a strip of parallel lines). */
const wholeFold = (q: number): number => (Math.abs(q - Math.round(q)) <= 1e-9 ? Math.max(1, Math.round(q)) : 1);

/** The multiset `values` with every multiplicity divided by the fold (always whole for a true fold). */
function perFold(values: number[], q: number): number[] {
  const k = wholeFold(q);
  if (k === 1) return values;
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  if ([...counts.values()].some(c => c % k !== 0)) return values;
  return values.filter((v, i) => values.indexOf(v) === i).flatMap(v => Array<number>(counts.get(v)! / k).fill(v));
}

export function varietyHash(T: Torus, C: Classified): string {
  if (C.poured) return fnv1a(JSON.stringify(['poured']));
  const [u, v] = C.translationBasis;
  const FA = Math.abs(u[0] * v[1] - u[1] * v[0]);
  const periodArea = T.faces.reduce((s, f) => s + f.areaMm2, 0);
  const classes = new Map<number, number[]>();
  C.faceClass.forEach((c, f) => { if (!classes.has(c)) classes.set(c, []); classes.get(c)!.push(f); });
  const tuples = [...classes.values()].map(members => {
    const f = T.faces[members[0]];
    const q = C.faceFold[f.id];
    return JSON.stringify([
      Math.round((members.length * q * FA) / periodArea) + 0,
      round(f.areaMm2 / (q * FA), 4),
      round((f.perimeterMm * f.perimeterMm) / (q * f.areaMm2), 3),
      f.holeCount % wholeFold(q) === 0 ? f.holeCount / wholeFold(q) : f.holeCount,
      f.wraps.length,
      perFold(f.boundaryDegrees, q).join(','),
    ]);
  });
  tuples.sort();
  return fnv1a(`[${[...tuples, JSON.stringify([C.rotationOrder, C.reflection])].join(',')}]`);
}
