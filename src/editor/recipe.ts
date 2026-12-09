// The recipe: what the editor saves, shares and undoes. Pure data, no DOM.

import { normalizeSeq, validateGeometry, type Geometry, type LatticeType, type SnapDensity } from '../kernel/index';
import { parseMaterial, type Material } from './material';
import { parsePaint, type Paint } from './paint';
import { DEFAULT_SURFACE, parseSurface, type Surface } from './surface';

/**
 * `material` absent means the grey placeholder; the key is never present as undefined or null.
 * `circleSteps`: polar snaps, N points round every full circle (see editor/snaps.ts polarSnaps).
 * Absent: the lattice's own steps only (8 on □, 12 on △ and ⬡), which the kernel always offers.
 */
export interface Recipe { version: 1; geometry: Geometry; snapDensity: SnapDensity; surface: Surface; material?: Material; circleSteps?: number; paint?: Paint }

export const MIN_CIRCLE_STEPS = 3;
export const MAX_CIRCLE_STEPS = 36;
/** The points round a circle the kernel offers on every lattice: its own angles. */
export const latticeCircleSteps = (l: LatticeType): number => (l === 'square' ? 8 : 12);

export const GREY_CUBE: Recipe = {
  version: 1,
  geometry: {
    skeleton: { lattice: 'square', cellMm: [300, 300], rotationDeg: 0, drop: [0, 1] },
    repeat: [1, 1],
    strokes: [],
    erasures: [],
    roles: [],
  },
  snapDensity: 2,
  surface: DEFAULT_SURFACE,
};

/** Old version → next version, keyed by the old version. Empty until the first public release. */
export const MIGRATIONS: Record<number, (old: unknown) => unknown> = {};

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Never throws: a recipe, or a terse error code. */
export function parseRecipe(json: unknown): { recipe: Recipe } | { error: string } {
  try {
    if (!isObject(json)) return { error: 'bad shape' };
    let cur: Record<string, unknown> = json;
    const v = cur.version;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return { error: 'bad version' };
    if (v > 1) return { error: 'newer version' };
    for (let n = v; n < 1; n++) {
      const m = MIGRATIONS[n];
      if (!m) return { error: 'bad version' };
      const out = m(cur);
      if (!isObject(out)) return { error: 'bad shape' };
      cur = out;
    }
    if (!isObject(cur.geometry)) return { error: 'bad shape' };
    const sd = cur.snapDensity ?? 2;
    if (sd !== 2 && sd !== 3 && sd !== 4 && sd !== 5 && sd !== 6) return { error: 'bad snapDensity' };
    const cs = cur.circleSteps;
    if (cs !== undefined && !(Number.isInteger(cs) && (cs as number) >= MIN_CIRCLE_STEPS && (cs as number) <= MAX_CIRCLE_STEPS)) return { error: 'bad circleSteps' };
    const sf = parseSurface(cur.surface);
    if ('error' in sf) return sf;
    const mt = parseMaterial(cur.material);
    if ('error' in mt) return mt;
    let geometry = JSON.parse(JSON.stringify(cur.geometry)) as Geometry;
    try {
      validateGeometry(geometry);
      geometry = normalizeSeq(geometry);
      validateGeometry(geometry); // stamps given to unstamped edits can pass MAX_SAFE_INTEGER
    } catch (e) {
      const code = typeof (e as { code?: unknown })?.code === 'string' ? (e as { code: string }).code : '';
      return { error: code ? `bad geometry: ${code}` : 'bad geometry' };
    }
    const recipe: Recipe = { version: 1, geometry, snapDensity: sd, surface: sf.surface };
    if (mt.material) recipe.material = mt.material;
    if (cs !== undefined) recipe.circleSteps = cs as number;
    const pt = parsePaint(cur.paint);
    if ('error' in pt) return pt;
    if (pt.paint && (pt.paint.slots.length > 0 || pt.paint.marks.length > 0)) recipe.paint = pt.paint;
    return { recipe };
  } catch {
    return { error: 'bad shape' };
  }
}

/** One higher than any seq in the geometry or the paint marks; 1 when there is none (seq 0 is the unstamped default). */
export function nextSeq(r: Recipe): number {
  const g = r.geometry;
  let m = 0;
  for (const s of g.strokes) m = Math.max(m, s.seq ?? 0);
  for (const e of g.erasures) m = Math.max(m, e.seq ?? 0);
  for (const x of g.roles) m = Math.max(m, x.at.seq ?? 0);
  for (const k of r.paint?.marks ?? []) m = Math.max(m, k.at.seq);
  return m + 1;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => k in b && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export function sameRecipe(a: Recipe, b: Recipe): boolean { return deepEqual(a, b); }
