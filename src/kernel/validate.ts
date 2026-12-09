// Shape validation of a Geometry at the public boundary.
//
// Recipes arrive from URL hashes: arbitrary, possibly malformed JSON. Before any stage runs, the
// whole structure is checked so that bad input throws GeometryError (`recipe-invalid`, or the
// skeleton codes of `validateSkeleton`) instead of a TypeError deep in the pipeline, an endless
// translate loop over absurd coordinates, or non-finite output.
//
// Only the shape is checked here, plus one bound on work: a periodic line between grid snaps may
// cross the period's sides at most MAX_LINE_CROSSINGS times per line period (a direction such as
// (1/16384, 1) would otherwise clip into tens of thousands of pieces and freeze the worker).
// Problems the pipeline can recover from (a snap that does not resolve, a degenerate stroke, an
// arc with only one of from/to, an erasure or role that finds no edge, a periodic line through an
// x-snap) stay notices.

import { GeometryError } from './errors';
import { dirPeriod, linePeriod } from './instantiate';
import { show, validateSkeleton } from './lattice';
import type { FaceRef, Geometry, SnapRef } from './types';

/** Largest |lattice coordinate| a snap or `near` may have: far beyond any drawing, small enough that translate searches stay bounded. */
export const MAX_LATTICE_COORD = 64;
/** Largest |numerator| and denominator of a snap fraction; keeps exact rational arithmetic within safe integers. */
export const MAX_RAT_TERM = 1_000_000;
/**
 * Most crossings of F's sides by one period of a periodic line: copies then lie about a cell / 128
 * apart. The gesture fuzzer's streams reach 99 (seed 7) and build in ~26 ms; (1/16384, 1) would
 * take seconds, and (1/999983, 1) used to fail as `internal`.
 */
export const MAX_LINE_CROSSINGS = 128;

const KINDS: readonly string[] = ['seg', 'line', 'arc'];
const ROLES: readonly string[] = ['joint', 'inlay', 'groove'];

const invalid = (where: string, what: string): GeometryError => new GeometryError('recipe-invalid', `${where}: ${what}`);
const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const isCoord = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= MAX_LATTICE_COORD;

function checkVec(x: unknown, where: string): void {
  if (!Array.isArray(x) || x.length !== 2 || !isCoord(x[0]) || !isCoord(x[1])) {
    throw invalid(where, `must be [x, y], finite, within ±${MAX_LATTICE_COORD} lattice units`);
  }
}

function checkRat(x: unknown, where: string): number {
  if (!Array.isArray(x) || x.length !== 2 || !Number.isInteger(x[0]) || !Number.isInteger(x[1]) || Math.abs(x[0]) > MAX_RAT_TERM || !(x[1] >= 1 && x[1] <= MAX_RAT_TERM)) {
    throw invalid(where, `must be a fraction [n, d] of integers, d in 1..${MAX_RAT_TERM}, |n| ≤ ${MAX_RAT_TERM}`);
  }
  return x[0] / x[1];
}

function checkSnap(x: unknown, where: string): void {
  if (!isObject(x)) throw invalid(where, 'snap must be an object');
  if (x.k === 'g') {
    for (const key of ['i', 'j'] as const) if (!Number.isInteger(x[key])) throw invalid(where, `${key} must be an integer`);
    const u = checkRat(x.u, `${where}.u`), v = checkRat(x.v, `${where}.v`);
    if (!isCoord((x.i as number) + u) || !isCoord((x.j as number) + v)) throw invalid(where, `lies beyond ±${MAX_LATTICE_COORD} lattice units`);
    return;
  }
  if (x.k === 'x') {
    if (typeof x.a !== 'string' || typeof x.b !== 'string') throw invalid(where, 'x-snap needs stroke ids a and b');
    checkVec(x.near, `${where}.near`);
    return;
  }
  if (x.k === 'f') {
    checkVec(x.near, `${where}.near`);
    return;
  }
  if (x.k === 'p') {
    if (typeof x.s !== 'string') throw invalid(where, 'p-snap needs a stroke id s');
    const f = checkRat(x.f, `${where}.f`);
    if (!(f >= 0 && f <= 1)) throw invalid(`${where}.f`, 'must lie in [0, 1]');
    checkVec(x.near, `${where}.near`);
    return;
  }
  throw invalid(where, `unknown snap kind ${show(x.k)}`);
}

/** `seq` (spec §12.4), when present, is a non-negative safe integer. */
function checkSeq(x: Record<string, unknown>, where: string): void {
  if (x.seq !== undefined && !(Number.isSafeInteger(x.seq) && (x.seq as number) >= 0)) throw invalid(where, `seq must be a non-negative safe integer, not ${typeof x.seq === 'number' ? String(x.seq) : show(x.seq)}`);
}

function checkEdgeRef(x: unknown, where: string): void {
  if (!isObject(x)) throw invalid(where, 'must be { stroke, near }');
  if (typeof x.stroke !== 'string') throw invalid(where, 'stroke must be a stroke id');
  checkVec(x.near, `${where}.near`);
  checkSeq(x, where);
}

const gcdAbs = (a: number, b: number): number => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
function tooFine(crossings: number, where: string): void {
  if (crossings > MAX_LINE_CROSSINGS) throw invalid(where, `periodic line crosses the period ${crossings} times (most ${MAX_LINE_CROSSINGS}); its direction is too steep or too fine`);
}

function checkStroke(x: unknown, where: string, repeat: [number, number]): void {
  if (!isObject(x)) throw invalid(where, 'stroke must be an object');
  if (typeof x.id !== 'string') throw invalid(where, 'id must be a string');
  where = `stroke ${x.id}`;
  if (!KINDS.includes(x.kind as string)) throw invalid(where, `unknown kind ${show(x.kind)}`);
  if (x.guide !== undefined && typeof x.guide !== 'boolean') throw invalid(where, 'guide must be a boolean');
  checkSeq(x, where);
  if (x.dir !== undefined && x.kind !== 'line') throw invalid(where, 'only a line takes dir');
  if (x.kind === 'arc') {
    checkSnap(x.c, `${where}.c`);
    checkSnap(x.r, `${where}.r`);
    if (x.from !== undefined) checkSnap(x.from, `${where}.from`);
    if (x.to !== undefined) checkSnap(x.to, `${where}.to`);
  } else if (x.kind === 'line' && x.dir !== undefined) {
    checkSnap(x.p, `${where}.p`);
    if (x.q !== undefined) throw invalid(where, 'a line takes q or dir, not both');
    const d = x.dir;
    if (!Array.isArray(d) || d.length !== 2 || !d.every(n => Number.isSafeInteger(n) && Math.abs(n) <= MAX_RAT_TERM) || gcdAbs(d[0], d[1]) !== 1) {
      throw invalid(`${where}.dir`, 'must be a primitive lattice direction [du, dv] of integers');
    }
    tooFine(dirPeriod(d as [number, number], repeat).crossings, where);
  } else {
    checkSnap(x.p, `${where}.p`);
    checkSnap(x.q, `${where}.q`);
    const p = x.p as SnapRef, q = x.q as SnapRef;
    if (x.kind === 'line' && p.k === 'g' && q.k === 'g') {
      const lp = linePeriod(p, q, repeat);
      if (lp !== null) tooFine(lp.crossings, where);
    }
  }
}

/** Throws GeometryError unless g has the shape of a Geometry (skeleton codes for the skeleton, else recipe-invalid). */
export function validateGeometry(g: unknown): asserts g is Geometry {
  if (!isObject(g)) throw invalid('recipe', 'must be an object');
  validateSkeleton(g.skeleton as Geometry['skeleton'], g.repeat as Geometry['repeat']);
  for (const key of ['strokes', 'erasures', 'roles'] as const) if (!Array.isArray(g[key])) throw invalid(key, 'must be an array');
  (g.strokes as unknown[]).forEach((s, k) => checkStroke(s, `strokes[${k}]`, g.repeat as [number, number]));
  (g.erasures as unknown[]).forEach((e, k) => checkEdgeRef(e, `erasures[${k}]`));
  (g.roles as unknown[]).forEach((r, k) => {
    if (!isObject(r)) throw invalid(`roles[${k}]`, 'must be { at, role }');
    checkEdgeRef(r.at, `roles[${k}].at`);
    if (!ROLES.includes(r.role as string)) throw invalid(`roles[${k}]`, `unknown role ${show(r.role)}`);
  });
}

/** Throws GeometryError('recipe-invalid') unless refs is an array of face refs `{ near, seq? }`. */
export function validateFaceRefs(refs: unknown): asserts refs is FaceRef[] {
  if (!Array.isArray(refs)) throw invalid('face refs', 'must be an array');
  refs.forEach((r, k) => {
    if (!isObject(r)) throw invalid(`face refs[${k}]`, 'must be { near, seq? }');
    checkVec(r.near, `face refs[${k}].near`);
    checkSeq(r, `face refs[${k}]`);
  });
}
