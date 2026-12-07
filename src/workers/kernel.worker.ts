// Web Worker boundary of the geometry kernel. The editor posts { id, geometry } (a recipe decoded
// from the URL hash: arbitrary, possibly malformed JSON) and gets back { id, ok: true, arrangement }
// or { id, ok: false, error: { code, message } }. A GeometryError keeps its code; anything else is
// a kernel bug and is reported as code 'internal'. This file lives outside src/kernel so the kernel
// keeps its ES2022-only lib.

import { buildArrangement, GeometryError, type Arrangement, type Geometry } from '../kernel/index';

export type KernelRequest = { id: unknown; geometry: Geometry };
export type KernelReply =
  | { id: unknown; ok: true; arrangement: Arrangement }
  | { id: unknown; ok: false; error: { code: string; message: string } };

// The worker global, typed narrowly: tsconfig.json carries the DOM lib, not WebWorker.
const scope = self as unknown as { onmessage: ((e: { data: unknown }) => void) | null; postMessage(message: KernelReply): void };

function reply(data: unknown): KernelReply {
  const msg = data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const id = msg.id;
  try {
    if (msg !== data) throw new GeometryError('recipe-invalid', 'message must be { id, geometry }');
    return { id, ok: true, arrangement: buildArrangement(msg.geometry as Geometry) };
  } catch (e) {
    if (e instanceof GeometryError) return { id, ok: false, error: { code: e.code, message: e.message } };
    return { id, ok: false, error: { code: 'internal', message: e instanceof Error ? `${e.name}: ${e.message}` : String(e) } };
  }
}

scope.onmessage = ({ data }) => scope.postMessage(reply(data));
