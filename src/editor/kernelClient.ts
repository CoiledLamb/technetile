// Latest-wins client of the kernel worker: at most one build in flight, a newer request replaces the
// pending one, and a build over timeoutMs is killed (the worker respawned). No DOM, Worker or timer
// types here: main.ts adapts the real ones to WorkerLike and Clock.

import type { Arrangement, FaceRef, Geometry, SnapPoint, Symmetry } from '../kernel/index';

export interface WorkerLike { postMessage(m: unknown): void; terminate(): void; onmessage: ((e: { data: unknown }) => void) | null; onerror?: ((e: { message?: string }) => void) | null }
/** `marks`: the paint marks' face refs this build resolved; `markFaces[k]` the torus faces mark k owns (paint.ts). */
export interface Built { geometry: Geometry; arrangement: Arrangement; snaps: SnapPoint[]; cellSymmetries: Symmetry[]; ms: number; marks?: FaceRef[]; markFaces?: number[][]; markNotices?: string[] }
export interface Failed { geometry: Geometry; code: string; message: string }
export interface KernelClient {
  request(g: Geometry, marks?: FaceRef[]): void; // latest wins; deep-equal (geometry and marks) to the last built or in-flight → ignored
  onBuilt(cb: (b: Built) => void): void;
  onFailed(cb: (f: Failed) => void): void; // codes include 'timeout'
  dispose(): void;
}
export interface Clock { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void }

export const BUILD_TIMEOUT_MS = 2000;

interface Req { geometry: Geometry; marks: FaceRef[] }

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => k in b && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export function createKernelClient(spawn: () => WorkerLike, clock: Clock, opts?: { timeoutMs?: number }): KernelClient {
  const timeoutMs = opts?.timeoutMs ?? BUILD_TIMEOUT_MS;
  const builtCbs: ((b: Built) => void)[] = [];
  const failedCbs: ((f: Failed) => void)[] = [];
  let worker: WorkerLike | null = null;
  let inFlight: { id: number; req: Req; t0: number; timer: unknown } | null = null;
  let pending: Req | null = null;
  let lastBuilt: Req | null = null;
  let nextId = 1;
  let disposed = false;

  function attach(): WorkerLike {
    const w = spawn();
    w.onmessage = e => { if (w === worker) onReply(e.data); };
    w.onerror = e => { if (w === worker) abort('worker-error', e.message ?? 'worker error'); };
    return w;
  }

  function send(q: Req): void {
    worker ??= attach();
    const id = nextId++;
    const timer = clock.setTimeout(onTimeout, timeoutMs);
    inFlight = { id, req: q, t0: Date.now(), timer };
    worker.postMessage(q.marks.length > 0 ? { id, geometry: q.geometry, marks: q.marks } : { id, geometry: q.geometry });
  }

  function next(): void {
    const g = pending;
    pending = null;
    if (g) send(g);
  }

  function onReply(data: unknown): void {
    const msg = data !== null && typeof data === 'object' ? data as Record<string, unknown> : null;
    if (disposed || !inFlight || !msg || msg.id !== inFlight.id) return;
    const done = inFlight;
    clock.clearTimeout(done.timer);
    inFlight = null;
    if (msg.ok === true) {
      lastBuilt = done.req;
      const b: Built = {
        geometry: done.req.geometry,
        marks: done.req.marks,
        markFaces: Array.isArray(msg.markFaces) ? msg.markFaces as number[][] : [],
        markNotices: Array.isArray(msg.markNotices) ? msg.markNotices as string[] : [],
        arrangement: msg.arrangement as Arrangement,
        snaps: msg.snaps as SnapPoint[],
        cellSymmetries: msg.cellSymmetries as Symmetry[],
        ms: Date.now() - done.t0,
      };
      next(); // dispatch the pending build before any callback can re-enter request()
      for (const cb of builtCbs) cb(b);
    } else {
      const err = msg.error !== null && typeof msg.error === 'object' ? msg.error as Record<string, unknown> : {};
      next();
      fail(done.req.geometry, typeof err.code === 'string' ? err.code : 'internal', typeof err.message === 'string' ? err.message : '');
    }
  }

  function onTimeout(): void { abort('timeout', `build over ${timeoutMs} ms`); }

  // Kill the worker, respawn it, report the in-flight build as failed, then drain pending.
  function abort(code: string, message: string): void {
    if (disposed || !inFlight) return;
    const done = inFlight;
    clock.clearTimeout(done.timer);
    inFlight = null;
    if (worker) { worker.onmessage = null; worker.onerror = null; worker.terminate(); }
    worker = attach();
    next();
    fail(done.req.geometry, code, message);
  }

  function fail(geometry: Geometry, code: string, message: string): void {
    for (const cb of failedCbs) cb({ geometry, code, message });
  }

  return {
    request(g, marks = []) {
      if (disposed) return;
      const q: Req = { geometry: g, marks };
      const latest = pending ?? inFlight?.req ?? lastBuilt;
      if (latest && deepEqual(q, latest)) return;
      if (inFlight) pending = inFlight && deepEqual(q, inFlight.req) ? null : q;
      else send(q);
    },
    onBuilt(cb) { builtCbs.push(cb); },
    onFailed(cb) { failedCbs.push(cb); },
    dispose() {
      disposed = true;
      if (inFlight) clock.clearTimeout(inFlight.timer);
      inFlight = null;
      pending = null;
      if (worker) { worker.onmessage = null; worker.onerror = null; worker.terminate(); }
      worker = null;
    },
  };
}
