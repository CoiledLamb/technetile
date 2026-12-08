// Web Worker that builds a recipe's arrangement and renders its thumbnail SVG, off the editor's own
// kernel worker so preset pictures never delay an editor build. Posts { id, geometry, opts } in and
// gets { id, svg } or { id, error } back. Malformed input is reported, never thrown: a GeometryError
// keeps its message, anything else is reported as an internal error. Lives outside src/kernel so the
// kernel keeps its ES2022-only lib.

import { buildArrangement, GeometryError, type Geometry } from '../kernel/index';
import { thumbnailSvg, type ThumbnailOpts } from '../editor/thumbnail';

export type ThumbRequest = { id: unknown; geometry: Geometry; opts?: ThumbnailOpts };
export type ThumbReply = { id: unknown; svg: string } | { id: unknown; error: string };

// The worker global, typed narrowly: tsconfig.json carries the DOM lib, not WebWorker.
const scope = self as unknown as { onmessage: ((e: { data: unknown }) => void) | null; postMessage(message: ThumbReply): void };

function reply(data: unknown): ThumbReply {
  const msg = data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const id = msg.id;
  try {
    if (msg !== data) throw new GeometryError('recipe-invalid', 'message must be { id, geometry }');
    const geometry = msg.geometry as Geometry;
    const arrangement = buildArrangement(geometry);
    return { id, svg: thumbnailSvg(arrangement, geometry.skeleton, (msg.opts ?? {}) as ThumbnailOpts) };
  } catch (e) {
    if (e instanceof GeometryError) return { id, error: e.message };
    return { id, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
}

scope.onmessage = ({ data }) => scope.postMessage(reply(data));
