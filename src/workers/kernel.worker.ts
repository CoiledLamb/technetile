// Web Worker boundary of the geometry kernel. The editor posts { id, geometry } (a recipe decoded
// from the URL hash: arbitrary, possibly malformed JSON) and gets back { id, ok: true, arrangement }
// plus the snaps and cell symmetries the editor needs, or { id, ok: false, error: { code, message } }. A GeometryError keeps its code; anything else is
// a kernel bug and is reported as code 'internal'. This file lives outside src/kernel so the kernel
// keeps its ES2022-only lib.

import { buildArrangement, GeometryError, intersectionSnapCandidates, resolveEachFaceRef, type Arrangement, type FaceRef, type Geometry, type SnapPoint, type Symmetry, type Vec2 } from '../kernel/index';

export type KernelRequest = { id: unknown; geometry: Geometry; marks?: FaceRef[] };
export type KernelReply =
  | { id: unknown; ok: true; arrangement: Arrangement; snaps: SnapPoint[]; cellSymmetries: Symmetry[]; markFaces: number[][]; markNotices: string[] }
  | { id: unknown; ok: false; error: { code: string; message: string } };

// The worker global, typed narrowly: tsconfig.json carries the DOM lib, not WebWorker.
const scope = self as unknown as { onmessage: ((e: { data: unknown }) => void) | null; postMessage(message: KernelReply): void };

// Symmetries of the bare skeleton (no strokes), cached per skeleton: they only change with it.
const cellCache = new Map<string, Symmetry[]>();
function cellSymmetries(g: Geometry): Symmetry[] {
  const key = JSON.stringify(g.skeleton);
  let s = cellCache.get(key);
  if (!s) {
    s = buildArrangement({ skeleton: g.skeleton, repeat: [1, 1], strokes: [], erasures: [], roles: [] }).classified.symmetries;
    if (cellCache.size >= 16) cellCache.clear();
    cellCache.set(key, s);
  }
  return s;
}

/** Window of the bounding box of the fundamental parallelogram F, in mm. */
function domainWindow(a: Arrangement): [Vec2, Vec2] {
  const { O, A, B } = a.domain;
  const xs = [O[0], O[0] + A[0], O[0] + B[0], O[0] + A[0] + B[0]];
  const ys = [O[1], O[1] + A[1], O[1] + B[1], O[1] + A[1] + B[1]];
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
}

let last: { key: string; arrangement: Arrangement; snaps: SnapPoint[]; cellSymmetries: Symmetry[] } | null = null;

function reply(data: unknown): KernelReply {
  const msg = data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const id = msg.id;
  try {
    if (msg !== data) throw new GeometryError('recipe-invalid', 'message must be { id, geometry }');
    const geometry = msg.geometry as Geometry;
    // A paint-only change resends the same geometry: reuse its build.
    const key = JSON.stringify(geometry);
    if (!last || last.key !== key) {
      const arrangement = buildArrangement(geometry);
      last = { key, arrangement, snaps: intersectionSnapCandidates(geometry, domainWindow(arrangement)), cellSymmetries: cellSymmetries(geometry) };
    }
    const marks = msg.marks === undefined ? [] : msg.marks as FaceRef[];
    const res = marks.length === 0 ? { faces: [], notices: [] } : resolveEachFaceRef(geometry, last.arrangement, marks);
    return { id, ok: true, arrangement: last.arrangement, snaps: last.snaps, cellSymmetries: last.cellSymmetries, markFaces: res.faces, markNotices: res.notices };
  } catch (e) {
    if (e instanceof GeometryError) return { id, ok: false, error: { code: e.code, message: e.message } };
    return { id, ok: false, error: { code: 'internal', message: e instanceof Error ? `${e.name}: ${e.message}` : String(e) } };
  }
}

scope.onmessage = ({ data }) => scope.postMessage(reply(data));
