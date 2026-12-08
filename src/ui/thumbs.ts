// Client of the thumbnail worker: a FIFO queue with one build in flight and a cache keyed by the
// recipe's geometry, so preset pictures never compete with the editor's own builds. Callbacks for the
// same uncached geometry share one build. A build over timeoutMs replaces the worker and is reported
// as { error: 'timeout' }. Failures are cached too, so a broken recipe is not rebuilt on every
// refresh. The cache keeps the THUMB_CACHE_LIMIT most recently used pictures. No DOM or Worker types:
// main.ts adapts the real ones.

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

export const THUMB_CACHE_LIMIT = 300;

interface Job { key: string; recipe: Recipe; cbs: ((t: Thumb) => void)[] }

export function createThumbs(spawn: () => WorkerLike, clock: Clock, opts?: { timeoutMs?: number; cacheLimit?: number }): Thumbs {
  const timeoutMs = opts?.timeoutMs ?? BUILD_TIMEOUT_MS;
  const cacheLimit = opts?.cacheLimit ?? THUMB_CACHE_LIMIT;
  const cache = new Map<string, Thumb>(); // insertion order = recency, oldest first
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

  function remember(key: string, t: Thumb): void {
    cache.delete(key);
    cache.set(key, t);
    if (cache.size > cacheLimit) cache.delete(cache.keys().next().value as string);
  }

  function finish(job: Job, t: Thumb): void {
    if (disposed) return;
    const had = cache.get(job.key);
    if ('error' in t && had && 'svg' in had) t = had; // a put while this build ran wins over its failure
    remember(job.key, t);
    pump(); // dispatch the next build before any callback can re-enter get()
    for (const cb of job.cbs) cb(t);
  }

  function onReply(data: unknown): void {
    const msg = data !== null && typeof data === 'object' ? data as Record<string, unknown> : null;
    if (disposed || !inFlight || !msg || msg.id !== inFlight.id) return;
    const { job, timer } = inFlight;
    clock.clearTimeout(timer);
    inFlight = null;
    finish(job, typeof msg.svg === 'string' ? { svg: msg.svg } : { error: typeof msg.error === 'string' ? msg.error : 'internal' });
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
      const hit = cache.get(key);
      if (hit !== undefined) { remember(key, hit); cb(hit); return; }
      const job = inFlight?.job.key === key ? inFlight.job : queue.find(j => j.key === key);
      if (job) { job.cbs.push(cb); return; }
      queue.push({ key, recipe: r, cbs: [cb] });
      pump();
    },
    put(r, arr) {
      if (disposed) return;
      remember(JSON.stringify(r.geometry), { svg: thumbnailSvg(arr, r.geometry.skeleton) });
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
