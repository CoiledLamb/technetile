// Latest-wins client of the kernel worker: at most one build in flight, a newer request replaces the
// pending one, and a build over timeoutMs is killed (the worker respawned). No DOM, Worker or timer
// types here: main.ts adapts the real ones to WorkerLike and Clock.

import type { Arrangement, Geometry, SnapPoint, Symmetry } from '../kernel/index';

export interface WorkerLike { postMessage(m: unknown): void; terminate(): void; onmessage: ((e: { data: unknown }) => void) | null; onerror?: ((e: { message?: string }) => void) | null }
export interface Built { geometry: Geometry; arrangement: Arrangement; snaps: SnapPoint[]; cellSymmetries: Symmetry[]; ms: number }
export interface Failed { geometry: Geometry; code: string; message: string }
export interface KernelClient {
  request(g: Geometry): void; // latest wins; deep-equal to the last built or in-flight geometry → ignored
  onBuilt(cb: (b: Built) => void): void;
  onFailed(cb: (f: Failed) => void): void; // codes include 'timeout'
  dispose(): void;
}
export interface Clock { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void }

export const BUILD_TIMEOUT_MS = 2000;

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
  let inFlight: { id: number; geometry: Geometry; t0: number; timer: unknown } | null = null;
  let pending: Geometry | null = null;
  let lastBuilt: Geometry | null = null;
  let nextId = 1;
  let disposed = false;

  function attach(): WorkerLike {
    const w = spawn();
    w.onmessage = e => { if (w === worker) onReply(e.data); };
    w.onerror = e => { if (w === worker) abort('worker-error', e.message ?? 'worker error'); };
    return w;
  }

  function send(g: Geometry): void {
    worker ??= attach();
    const id = nextId++;
    const timer = clock.setTimeout(onTimeout, timeoutMs);
    inFlight = { id, geometry: g, t0: Date.now(), timer };
    worker.postMessage({ id, geometry: g });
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
      lastBuilt = done.geometry;
      const b: Built = {
        geometry: done.geometry,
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
      fail(done.geometry, typeof err.code === 'string' ? err.code : 'internal', typeof err.message === 'string' ? err.message : '');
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
    fail(done.geometry, code, message);
  }

  function fail(geometry: Geometry, code: string, message: string): void {
    for (const cb of failedCbs) cb({ geometry, code, message });
  }

  return {
    request(g) {
      if (disposed) return;
      const latest = pending ?? inFlight?.geometry ?? lastBuilt;
      if (latest && deepEqual(g, latest)) return;
      if (inFlight) pending = inFlight && deepEqual(g, inFlight.geometry) ? null : g;
      else send(g);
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
