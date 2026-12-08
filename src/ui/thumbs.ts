// Client of the thumbnail worker: a FIFO queue with one build in flight and a cache keyed by the
// recipe's geometry, so preset pictures never compete with the editor's own builds. Callbacks for the
// same uncached geometry share one build. A build over timeoutMs replaces the worker and is reported
// as { error: 'timeout' }. Errors are not cached. No DOM or Worker types: main.ts adapts the real ones.

import { BUILD_TIMEOUT_MS, type Clock, type WorkerLike } from '../editor/kernelClient';
import { thumbnailSvg } from '../editor/thumbnail';
import type { Recipe } from '../editor/recipe';
import type { Arrangement } from '../kernel/index';

export type Thumb = { svg: string } | { error: string };
export interface Thumbs {
  get(r: Recipe, cb: (t: Thumb) => void): void; // cached → answered at once; else queued
  put(r: Recipe, arr: Arrangement): void;       // fill the cache from the editor's own build
  dispose(): void;
}

interface Job { key: string; recipe: Recipe; cbs: ((t: Thumb) => void)[] }

export function createThumbs(spawn: () => WorkerLike, clock: Clock, opts?: { timeoutMs?: number }): Thumbs {
  const timeoutMs = opts?.timeoutMs ?? BUILD_TIMEOUT_MS;
  const cache = new Map<string, string>();
  const queue: Job[] = [];
  let worker: WorkerLike | null = null;
  let inFlight: { id: number; job: Job; timer: unknown } | null = null;
  let nextId = 1;
  let disposed = false;

  function attach(): WorkerLike {
    const w = spawn();
    w.onmessage = e => { if (w === worker) onReply(e.data); };
    w.onerror = e => { if (w === worker) abort(e.message ?? 'worker error'); };
    return w;
  }

  function pump(): void {
    if (disposed || inFlight) return;
    const job = queue.shift();
    if (!job) return;
    worker ??= attach();
    const id = nextId++;
    inFlight = { id, job, timer: clock.setTimeout(() => abort('timeout'), timeoutMs) };
    worker.postMessage({ id, geometry: job.recipe.geometry, opts: {} });
  }

  function finish(job: Job, t: Thumb): void {
    if (disposed) return;
    pump(); // dispatch the next build before any callback can re-enter get()
    for (const cb of job.cbs) cb(t);
  }

  function onReply(data: unknown): void {
    const msg = data !== null && typeof data === 'object' ? data as Record<string, unknown> : null;
    if (disposed || !inFlight || !msg || msg.id !== inFlight.id) return;
    const { job, timer } = inFlight;
    clock.clearTimeout(timer);
    inFlight = null;
    if (typeof msg.svg === 'string') {
      cache.set(job.key, msg.svg);
      finish(job, { svg: msg.svg });
    } else {
      finish(job, { error: typeof msg.error === 'string' ? msg.error : 'internal' });
    }
  }

  // Kill the worker, respawn it lazily, report the in-flight job as failed, then drain the queue.
  function abort(error: string): void {
    if (disposed || !inFlight) return;
    const { job, timer } = inFlight;
    clock.clearTimeout(timer);
    inFlight = null;
    if (worker) { worker.onmessage = null; worker.onerror = null; worker.terminate(); }
    worker = null;
    finish(job, { error });
  }

  return {
    get(r, cb) {
      if (disposed) return;
      const key = JSON.stringify(r.geometry);
      const svg = cache.get(key);
      if (svg !== undefined) { cb({ svg }); return; }
      const job = inFlight?.job.key === key ? inFlight.job : queue.find(j => j.key === key);
      if (job) { job.cbs.push(cb); return; }
      queue.push({ key, recipe: r, cbs: [cb] });
      pump();
    },
    put(r, arr) {
      if (disposed) return;
      cache.set(JSON.stringify(r.geometry), thumbnailSvg(arr, r.geometry.skeleton));
    },
    dispose() {
      disposed = true;
      if (inFlight) clock.clearTimeout(inFlight.timer);
      inFlight = null;
      queue.length = 0;
      if (worker) { worker.onmessage = null; worker.onerror = null; worker.terminate(); }
      worker = null;
    },
  };
}
