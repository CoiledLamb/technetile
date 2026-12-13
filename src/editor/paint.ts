// Placement (roadmap 4b): which paint slot each piece of the pattern gets. A slot is a colour and how
// that colour renders (plain, or the floor's stone). Marks are clicks of the paint tool: a face ref
// (kernel/faceRefs.ts) plus the slot it put there, filling the clicked face's whole congruence class,
// or with `one` just the piece under it. Marks stack in seq order, later over earlier. Pure, no DOM.

import type { Arrangement, FaceRef, Vec2 } from '../kernel/index';
import { locateFace, normalizeSeq, toLattice } from '../kernel/index';
import { hitEdge } from './hit';
import { nextSeq, type Recipe } from './recipe';

export type SlotMaterial = 'plain' | 'stone';
export interface PaintSlot { id: string; colour: string; material: SlotMaterial }
export interface Mark { at: FaceRef & { seq: number }; slot: string; one?: true }
export interface Paint { slots: PaintSlot[]; marks: Mark[] }

export const MAX_SLOTS = 9; // number keys 1–9 pick them
/** New slots cycle through these: light ground, dark figure, then mid tones. Starting points only. */
export const SLOT_STARTS: readonly string[] = ['#d9d3c7', '#2f3b4c', '#8a9a7b', '#b5643c', '#c9b27a', '#5b7f95', '#7a4a5a', '#e8e4dc', '#4a4744'];

const HEX = /^#[0-9a-f]{6}$/;
const ID = /^[a-z0-9-]{1,16}$/;
const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const isVec = (x: unknown): x is Vec2 => Array.isArray(x) && x.length === 2 && x.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e6);
const isSeq = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

/** Absent: nothing painted. Anything malformed is refused, as other recipe fields are. */
export function parsePaint(x: unknown): { paint: Paint | null } | { error: 'bad paint' } {
  const bad = { error: 'bad paint' } as const;
  if (x === undefined) return { paint: null };
  if (!isObject(x) || !Array.isArray(x.slots) || !Array.isArray(x.marks)) return bad;
  if (x.slots.length > MAX_SLOTS) return bad;
  const slots: PaintSlot[] = [];
  for (const s of x.slots) {
    if (!isObject(s) || typeof s.id !== 'string' || !ID.test(s.id) || typeof s.colour !== 'string' || !HEX.test(s.colour)) return bad;
    if (s.material !== 'plain' && s.material !== 'stone') return bad;
    if (slots.some(t => t.id === s.id)) return bad;
    slots.push({ id: s.id, colour: s.colour, material: s.material });
  }
  const marks: Mark[] = [];
  for (const m of x.marks) {
    if (!isObject(m) || !isObject(m.at) || !isVec(m.at.near) || !isSeq(m.at.seq) || typeof m.slot !== 'string') return bad;
    if (!slots.some(s => s.id === m.slot)) return bad;
    if (m.one !== undefined && m.one !== true) return bad;
    marks.push({ at: { near: [m.at.near[0], m.at.near[1]], seq: m.at.seq }, slot: m.slot, ...(m.one ? { one: true as const } : {}) });
  }
  return { paint: { slots, marks } };
}

const paintOf = (r: Recipe): Paint => r.paint ?? { slots: [], marks: [] };
const withPaint = (r: Recipe, p: Paint): Recipe => {
  if (p.slots.length === 0 && p.marks.length === 0) { const { paint: _p, ...rest } = r; return rest; }
  return { ...r, paint: p };
};

/** A new slot at the end, with the next starting colour; the same recipe when there are MAX_SLOTS. */
export function addSlot(r: Recipe, colour?: string, material: SlotMaterial = 'plain'): Recipe {
  const p = paintOf(r);
  if (p.slots.length >= MAX_SLOTS) return r;
  let n = p.slots.length + 1;
  while (p.slots.some(s => s.id === `s${n}`)) n++;
  const c = colour && HEX.test(colour) ? colour : SLOT_STARTS[p.slots.length % SLOT_STARTS.length];
  return withPaint(r, { ...p, slots: [...p.slots, { id: `s${n}`, colour: c, material }] });
}

/** Drops the slot and every mark that put it anywhere: those pieces fall back to what lies under them. */
export function removeSlot(r: Recipe, id: string): Recipe {
  const p = paintOf(r);
  if (!p.slots.some(s => s.id === id)) return r;
  return withPaint(r, { slots: p.slots.filter(s => s.id !== id), marks: p.marks.filter(m => m.slot !== id) });
}

export function setSlot(r: Recipe, id: string, patch: Partial<Omit<PaintSlot, 'id'>>): Recipe {
  const p = paintOf(r);
  const s = p.slots.find(x => x.id === id);
  if (!s) return r;
  const colour = patch.colour !== undefined && HEX.test(patch.colour) ? patch.colour : s.colour;
  const material = patch.material ?? s.material;
  if (colour === s.colour && material === s.material) return r;
  return withPaint(r, { ...p, slots: p.slots.map(x => (x.id === id ? { id, colour, material } : x)) });
}

/** Swaps two slots' contents (colour and material) but not their places: figure/ground inversion. */
export function swapSlots(r: Recipe, a: string, b: string): Recipe {
  const p = paintOf(r);
  const sa = p.slots.find(x => x.id === a), sb = p.slots.find(x => x.id === b);
  if (!sa || !sb || a === b) return r;
  return withPaint(r, { ...p, slots: p.slots.map(x => (x.id === a ? { ...sb, id: a } : x.id === b ? { ...sa, id: b } : x)) });
}

/** The marks a build resolves: their face refs, in recipe order. */
export const markRefs = (r: Recipe): FaceRef[] => (r.paint?.marks ?? []).map(m => m.at);

// ---------------------------------------------------------------------------------------------
// Resolution: marks → slot per physical piece

/** Per torus face, its physical piece. */
export function pieceOfFace(arr: Arrangement): number[] {
  const out: number[] = new Array(arr.torus.faces.length).fill(-1);
  arr.classified.physicalPieces.forEach(pp => { for (const f of pp.faces) out[f] = pp.id; });
  return out;
}

/** The pieces a mark paints, given the faces its ref owns now: their pieces, or with a class mark every piece holding a face of their classes. */
function piecesOfMark(arr: Arrangement, pof: number[], m: Mark, faces: number[]): number[] {
  if (m.one) return [...new Set(faces.map(f => pof[f]).filter(p => p >= 0))];
  const cls = new Set(faces.map(f => arr.classified.faceClass[f]));
  const out = new Set<number>();
  arr.torus.faces.forEach(f => { if (cls.has(arr.classified.faceClass[f.id]) && pof[f.id] >= 0) out.add(pof[f.id]); });
  return [...out];
}

/**
 * The slot id of every physical piece, or null where no mark reaches it. `markFaces[k]` is the
 * torus faces mark k's ref owns in `arr` (kernel resolveEachFaceRef); marks apply in seq order,
 * recipe order breaking ties, so a later mark wins where two meet.
 */
export function pieceSlots(arr: Arrangement, paint: Paint | null | undefined, markFaces: number[][]): (string | null)[] {
  const out: (string | null)[] = new Array(arr.classified.physicalPieces.length).fill(null);
  if (!paint) return out;
  const pof = pieceOfFace(arr);
  const order = paint.marks.map((m, k) => k).sort((a, b) => paint.marks[a].at.seq - paint.marks[b].at.seq || a - b);
  for (const k of order) {
    const m = paint.marks[k];
    for (const p of piecesOfMark(arr, pof, m, markFaces[k] ?? [])) out[p] = m.slot;
  }
  return out;
}

/** Per torus face, the slot its piece has (null: unpainted). */
export function faceSlots(arr: Arrangement, slots: (string | null)[]): (string | null)[] {
  const pof = pieceOfFace(arr);
  return arr.torus.faces.map(f => (pof[f.id] >= 0 ? slots[pof[f.id]] ?? null : null));
}

// ---------------------------------------------------------------------------------------------
// The paint tool's edits

/**
 * A click at `cursor` (mm) with slot `slot`: one new mark, stamped with markSeq. The same recipe when
 * the click is on or right by a real edge (no face), the slot is unknown, or every piece it would paint already has
 * that slot (a repeated click adds nothing to the undo stack). `current` is the slot per physical
 * piece now (pieceSlots of the present build).
 */
export function paintAt(r: Recipe, arr: Arrangement, current: (string | null)[], cursor: Vec2, slot: string, one: boolean): Recipe {
  const p = paintOf(r);
  if (!p.slots.some(s => s.id === slot)) return r;
  const face = locateFace(arr, cursor);
  if (face < 0 || onEdge(arr, r, cursor)) return r;
  const m: Mark = { at: { near: nearOfPoint(r, arr, cursor), seq: markSeq(r) }, slot, ...(one ? { one: true as const } : {}) };
  const hits = piecesOfMark(arr, pieceOfFace(arr), m, [face]);
  if (hits.length === 0 || hits.every(h => current[h] === slot)) return r;
  return withPaint(r, { ...p, marks: [...p.marks, m] });
}

/**
 * A new mark's seq: after every edit, counting unstamped erasures and roles where the kernel puts
 * them (normalizeSeq: after every stamped edit), so the mark's old arrangement is the current one.
 */
export function markSeq(r: Recipe): number {
  const n = normalizeSeq(r.geometry);
  let m = nextSeq(r) - 1;
  for (const e of n.erasures) m = Math.max(m, e.seq ?? 0);
  for (const x of n.roles) m = Math.max(m, x.at.seq ?? 0);
  return m + 1;
}

/** Within twice the kernel's face-ref edge reach (faceRefs.ts: 4 × tolMm) of a real edge: a ref there would name no face. */
const onEdge = (arr: Arrangement, r: Recipe, p: Vec2): boolean => hitEdge(arr, r, p, 8 * arr.domain.tolMm, () => true) !== null;

/** The slot under the cursor (eyedropper), or null. */
export function slotAt(arr: Arrangement, current: (string | null)[], cursor: Vec2): string | null {
  const face = locateFace(arr, cursor);
  if (face < 0) return null;
  const pp = pieceOfFace(arr)[face];
  return pp >= 0 ? current[pp] ?? null : null;
}

/** The cursor moved into the period cell at the origin, in lattice coordinates, as face refs store it. */
export function nearOfPoint(r: Recipe, arr: Arrangement, p: Vec2): Vec2 {
  const { A, B } = arr.period;
  const det = A[0] * B[1] - A[1] * B[0];
  const u = (p[0] * B[1] - p[1] * B[0]) / det, v = (A[0] * p[1] - A[1] * p[0]) / det;
  const fu = Math.floor(u), fv = Math.floor(v);
  const q: Vec2 = [p[0] - fu * A[0] - fv * B[0], p[1] - fu * A[1] - fv * B[1]];
  const n = toLattice(r.geometry.skeleton, q);
  return [n[0] + 0, n[1] + 0];
}

// ---------------------------------------------------------------------------------------------
// Against a build

/**
 * The slot per physical piece of a build, for the paint in `r`. The build may lag the recipe by a
 * paint edit: each mark takes the faces the build resolved for an identical ref, and a mark the
 * build has not seen yet paints nothing until the next build.
 */
export function slotsOfBuild(paint: Paint | null | undefined, b: { arrangement: Arrangement; marks?: FaceRef[]; markFaces?: number[][] }): (string | null)[] {
  if (!paint || paint.marks.length === 0) return new Array(b.arrangement.classified.physicalPieces.length).fill(null);
  const seen = new Map<string, number[]>();
  (b.marks ?? []).forEach((m, k) => seen.set(JSON.stringify([m.near, m.seq]), b.markFaces?.[k] ?? []));
  const faces = paint.marks.map(m => seen.get(JSON.stringify([m.at.near, m.at.seq])) ?? []);
  return pieceSlots(b.arrangement, paint, faces);
}

/** What the baker takes: per physical piece, its slot's colour and material, or null. */
export function piecePaint(paint: Paint | null | undefined, slots: (string | null)[]): ({ colour: string; material: SlotMaterial } | null)[] {
  const byId = new Map((paint?.slots ?? []).map(s => [s.id, s]));
  return slots.map(id => {
    const s = id === null ? undefined : byId.get(id);
    return s ? { colour: s.colour, material: s.material } : null;
  });
}

export function samePaint(a: Paint | null, b: Paint | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
