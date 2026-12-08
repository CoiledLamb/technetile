import { expect, test } from 'vitest';
import { DEFAULT_SURFACE } from '../../src/editor/surface';
import { createThumbs, type Thumb } from '../../src/ui/thumbs';
import type { Clock, WorkerLike } from '../../src/editor/kernelClient';
import type { Recipe } from '../../src/editor/recipe';
import { buildArrangement } from '../../src/kernel';
import { greyCube } from '../kernel/helpers';

class FakeWorker implements WorkerLike {
  posted: { id: number; geometry: unknown; opts: unknown }[] = [];
  terminated = false;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  postMessage(m: unknown): void { this.posted.push(m as { id: number; geometry: unknown; opts: unknown }); }
  terminate(): void { this.terminated = true; }
  reply(data: unknown): void { this.onmessage?.({ data }); }
  svg(i = this.posted.length - 1, svg = `<svg ${i}/>`): void { this.reply({ id: this.posted[i].id, svg }); }
}

class FakeClock implements Clock {
  now = 0;
  timers = new Map<number, { at: number; fn: () => void }>();
  private next = 1;
  setTimeout(fn: () => void, ms: number): unknown { const h = this.next++; this.timers.set(h, { at: this.now + ms, fn }); return h; }
  clearTimeout(h: unknown): void { this.timers.delete(h as number); }
  advance(ms: number): void {
    this.now += ms;
    for (const [h, t] of [...this.timers]) if (t.at <= this.now && this.timers.delete(h)) t.fn();
  }
}

const recipe = (w: number): Recipe => ({ version: 1, geometry: { ...greyCube(), skeleton: { ...greyCube().skeleton, cellMm: [w, w] } }, snapDensity: 2, surface: DEFAULT_SURFACE });

function setup() {
  const workers: FakeWorker[] = [];
  const clock = new FakeClock();
  const thumbs = createThumbs(() => { const w = new FakeWorker(); workers.push(w); return w; }, clock);
  return { workers, clock, thumbs };
}

test('cached recipes answer without the worker', () => {
  const { workers, thumbs } = setup();
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t));
  workers[0].svg();
  expect(got).toEqual([{ svg: '<svg 0/>' }]);
  thumbs.get(recipe(100), t => got.push(t));
  expect(got).toHaveLength(2);
  expect(got[1]).toEqual({ svg: '<svg 0/>' });
  expect(workers[0].posted).toHaveLength(1);
});

test('requests run one at a time in order', () => {
  const { workers, thumbs } = setup();
  const order: string[] = [];
  thumbs.get(recipe(100), () => order.push('a'));
  thumbs.get(recipe(200), () => order.push('b'));
  thumbs.get(recipe(300), () => order.push('c'));
  const w = workers[0];
  expect(w.posted).toHaveLength(1);
  expect(w.posted[0].geometry).toEqual(recipe(100).geometry);
  w.svg();
  expect(order).toEqual(['a']);
  expect(w.posted).toHaveLength(2);
  expect(w.posted[1].geometry).toEqual(recipe(200).geometry);
  w.svg();
  expect(w.posted).toHaveLength(3);
  w.svg();
  expect(order).toEqual(['a', 'b', 'c']);
});

test('requests for the same uncached geometry share one build', () => {
  const { workers, thumbs } = setup();
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t));
  thumbs.get(recipe(100), t => got.push(t));
  thumbs.get(recipe(200), () => {});
  thumbs.get(recipe(200), t => got.push(t));
  workers[0].svg();
  expect(got).toHaveLength(2);
  workers[0].svg();
  expect(got).toHaveLength(3);
  expect(workers[0].posted).toHaveLength(2);
});

test('a failed build yields an error thumbnail and the queue moves on', () => {
  const { workers, thumbs } = setup();
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t));
  thumbs.get(recipe(200), t => got.push(t));
  workers[0].reply({ id: workers[0].posted[0].id, error: 'bad' });
  expect(got).toEqual([{ error: 'bad' }]);
  expect(workers[0].posted).toHaveLength(2);
  workers[0].svg();
  expect(got[1]).toEqual({ svg: '<svg 1/>' });
});

test('a timeout replaces the worker and moves on', () => {
  const { workers, clock, thumbs } = setup();
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t));
  thumbs.get(recipe(200), t => got.push(t));
  clock.advance(2000);
  expect(got).toEqual([{ error: 'timeout' }]);
  expect(workers[0].terminated).toBe(true);
  expect(workers).toHaveLength(2);
  expect(workers[1].posted).toHaveLength(1);
  expect(workers[1].posted[0].geometry).toEqual(recipe(200).geometry);
  workers[0].reply({ id: workers[0].posted[0].id, svg: 'late' });
  expect(got).toHaveLength(1);
  workers[1].svg();
  expect(got[1]).toEqual({ svg: '<svg 0/>' });
});

test('put answers later gets for that geometry', () => {
  const { workers, thumbs } = setup();
  thumbs.put(recipe(100), buildArrangement(recipe(100).geometry));
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t));
  expect(got).toHaveLength(1);
  expect('svg' in got[0] && got[0].svg.startsWith('<svg')).toBe(true);
  expect(workers).toHaveLength(0);
});

test('a failed build is remembered: later gets answer it without the worker', () => {
  const { workers, clock, thumbs } = setup();
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t));
  workers[0].reply({ id: workers[0].posted[0].id, error: 'bad' });
  thumbs.get(recipe(200), t => got.push(t));
  clock.advance(2000); // a timeout is remembered too
  thumbs.get(recipe(100), t => got.push(t));
  thumbs.get(recipe(200), t => got.push(t));
  expect(got).toEqual([{ error: 'bad' }, { error: 'timeout' }, { error: 'bad' }, { error: 'timeout' }]);
  expect(workers[0].posted).toHaveLength(2);
  expect(workers).toHaveLength(1); // nothing re-queued, so no new worker was spawned
});

test('put replaces a remembered failure', () => {
  const { workers, thumbs } = setup();
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t));
  workers[0].reply({ id: workers[0].posted[0].id, error: 'bad' });
  thumbs.put(recipe(100), buildArrangement(recipe(100).geometry));
  thumbs.get(recipe(100), t => got.push(t));
  expect('svg' in got[1]).toBe(true);
});

test('the cache keeps the most recently used pictures up to its limit', () => {
  const workers: FakeWorker[] = [];
  const thumbs = createThumbs(() => { const w = new FakeWorker(); workers.push(w); return w; }, new FakeClock(), { cacheLimit: 2 });
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t)); workers[0].svg();
  thumbs.get(recipe(200), t => got.push(t)); workers[0].svg();
  thumbs.get(recipe(100), t => got.push(t)); // a hit makes 100 the most recent
  thumbs.put(recipe(300), buildArrangement(recipe(300).geometry)); // over the limit: 200 goes
  expect(workers[0].posted).toHaveLength(2);
  thumbs.get(recipe(100), t => got.push(t));
  thumbs.get(recipe(300), t => got.push(t));
  expect(workers[0].posted).toHaveLength(2);
  thumbs.get(recipe(200), t => got.push(t));
  expect(workers[0].posted).toHaveLength(3);
});

test('a failure arriving after put does not replace its picture', () => {
  const { workers, thumbs } = setup();
  const got: Thumb[] = [];
  thumbs.get(recipe(100), t => got.push(t));
  thumbs.put(recipe(100), buildArrangement(recipe(100).geometry));
  workers[0].reply({ id: workers[0].posted[0].id, error: 'bad' });
  thumbs.get(recipe(100), t => got.push(t));
  expect(got.map(t => 'svg' in t)).toEqual([true, true]);
  expect(workers[0].posted).toHaveLength(1);
});
