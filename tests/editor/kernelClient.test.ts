import { expect, test } from 'vitest';
import { createKernelClient, type Built, type Clock, type WorkerLike } from '../../src/editor/kernelClient';
import type { Geometry } from '../../src/kernel';
import { greyCube } from '../kernel/helpers';

class FakeWorker implements WorkerLike {
  posted: { id: number; geometry: Geometry }[] = [];
  terminated = false;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  postMessage(m: unknown): void { this.posted.push(m as { id: number; geometry: Geometry }); }
  terminate(): void { this.terminated = true; }
  reply(data: unknown): void { this.onmessage?.({ data }); }
  ok(i = this.posted.length - 1): void {
    this.reply({ id: this.posted[i].id, ok: true, arrangement: { tag: i }, snaps: [], cellSymmetries: [] });
  }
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

const wide = (w: number): Geometry => ({ ...greyCube(), skeleton: { ...greyCube().skeleton, cellMm: [w, w] } });

function setup() {
  const workers: FakeWorker[] = [];
  const clock = new FakeClock();
  const client = createKernelClient(() => { const w = new FakeWorker(); workers.push(w); return w; }, clock);
  const built: Built[] = [];
  const failed: { geometry: Geometry; code: string; message: string }[] = [];
  client.onBuilt(b => built.push(b));
  client.onFailed(f => failed.push(f));
  return { workers, clock, client, built, failed };
}

test('only one build is in flight', () => {
  const { workers, client, built } = setup();
  const [a, b, c] = [wide(100), wide(200), wide(300)];
  client.request(a); client.request(b); client.request(c);
  const w = workers[0];
  expect(w.posted).toHaveLength(1);
  expect(w.posted[0].geometry).toEqual(a);
  w.ok();
  expect(built).toHaveLength(1);
  expect(built[0].geometry).toEqual(a);
  expect(w.posted).toHaveLength(2);
  expect(w.posted[1].geometry).toEqual(c);
  w.ok();
  expect(built).toHaveLength(2);
  expect(w.posted).toHaveLength(2);
});

test('a request equal to the last built geometry is ignored', () => {
  const { workers, client } = setup();
  client.request(wide(100));
  workers[0].ok();
  client.request(wide(100));
  expect(workers[0].posted).toHaveLength(1);
});

test('a request equal to the in-flight geometry is ignored', () => {
  const { workers, client } = setup();
  client.request(wide(100));
  client.request(wide(100));
  workers[0].ok();
  expect(workers[0].posted).toHaveLength(1);
});

test('returning to the last built geometry while another is in flight still builds it', () => {
  const { workers, client, built } = setup();
  client.request(wide(100)); workers[0].ok();
  client.request(wide(200));
  client.request(wide(100));
  workers[0].ok();
  expect(workers[0].posted.map(p => p.geometry)).toEqual([wide(100), wide(200), wide(100)]);
  workers[0].ok();
  expect(built.map(b => b.geometry)).toEqual([wide(100), wide(200), wide(100)]);
});

test('a hung build times out', () => {
  const { workers, clock, client, failed } = setup();
  client.request(wide(100));
  client.request(wide(200));
  clock.advance(1999);
  expect(workers).toHaveLength(1);
  clock.advance(1);
  expect(workers[0].terminated).toBe(true);
  expect(workers).toHaveLength(2);
  expect(failed).toHaveLength(1);
  expect(failed[0]).toMatchObject({ code: 'timeout', geometry: wide(100) });
  expect(workers[1].posted).toHaveLength(1);
  expect(workers[1].posted[0].geometry).toEqual(wide(200));
});

test('a late reply from a killed worker is dropped', () => {
  const { workers, clock, client, built, failed } = setup();
  client.request(wide(100));
  client.request(wide(200));
  clock.advance(2000);
  workers[0].ok(0);
  workers[0].reply({ id: workers[0].posted[0].id, ok: false, error: { code: 'x', message: 'x' } });
  expect(built).toHaveLength(0);
  expect(failed).toHaveLength(1);
  workers[1].ok();
  expect(built).toHaveLength(1);
  expect(built[0].geometry).toEqual(wide(200));
});

test('a reply that finishes in time cancels the timeout', () => {
  const { workers, clock, client, failed } = setup();
  client.request(wide(100));
  workers[0].ok();
  clock.advance(5000);
  expect(failed).toHaveLength(0);
  expect(workers).toHaveLength(1);
});

test('failures carry the kernel code', () => {
  const { workers, client, failed } = setup();
  client.request(wide(100));
  workers[0].reply({ id: workers[0].posted[0].id, ok: false, error: { code: 'recipe-invalid', message: 'bad' } });
  expect(failed).toEqual([{ geometry: wide(100), code: 'recipe-invalid', message: 'bad' }]);
});

test('dispose terminates the worker and silences callbacks', () => {
  const { workers, clock, client, built, failed } = setup();
  client.request(wide(100));
  client.dispose();
  expect(workers[0].terminated).toBe(true);
  workers[0].ok(0);
  clock.advance(5000);
  expect(built).toHaveLength(0);
  expect(failed).toHaveLength(0);
});

test('a live worker reply with a stale or unknown id is ignored', () => {
  const { workers, client, built, failed } = setup();
  client.request(wide(100));
  const w = workers[0];
  w.reply({ id: 999, ok: true, arrangement: {}, snaps: [], cellSymmetries: [] });
  w.reply({ id: 999, ok: false, error: { code: 'x', message: 'x' } });
  w.reply('junk');
  expect(built).toHaveLength(0);
  expect(failed).toHaveLength(0);
  w.ok();
  expect(built).toHaveLength(1);
});

test('a request made inside onBuilt keeps one in flight and the newest wins', () => {
  const { workers, clock, client, built } = setup();
  client.onBuilt(b => { if (b.geometry.skeleton.cellMm[0] === 100) client.request(wide(400)); });
  client.request(wide(100));
  client.request(wide(200));
  workers[0].ok();
  expect(workers[0].posted.map(p => p.geometry)).toEqual([wide(100), wide(200)]);
  workers[0].ok();
  expect(workers[0].posted.map(p => p.geometry)).toEqual([wide(100), wide(200), wide(400)]);
  clock.advance(1999);
  expect(workers).toHaveLength(1);
  workers[0].ok();
  expect(built.map(b => b.geometry)).toEqual([wide(100), wide(200), wide(400)]);
  clock.advance(5000);
  expect(workers).toHaveLength(1);
});

test('a request made inside onFailed keeps one in flight and the newest wins', () => {
  const { workers, clock, client, failed } = setup();
  client.onFailed(() => client.request(wide(400)));
  client.request(wide(100));
  client.request(wide(200));
  const w = workers[0];
  w.reply({ id: w.posted[0].id, ok: false, error: { code: 'recipe-invalid', message: 'm' } });
  expect(failed).toHaveLength(1);
  expect(w.posted.map(p => p.geometry)).toEqual([wide(100), wide(200)]);
  w.ok();
  expect(w.posted.map(p => p.geometry)).toEqual([wide(100), wide(200), wide(400)]);
  clock.advance(1999);
  expect(workers).toHaveLength(1);
});

test('a throwing onBuilt does not strand the pending request', () => {
  const { workers, client } = setup();
  client.onBuilt(() => { throw new Error('boom'); });
  client.request(wide(100));
  client.request(wide(200));
  expect(() => workers[0].ok()).toThrow('boom');
  expect(workers[0].posted.map(p => p.geometry)).toEqual([wide(100), wide(200)]);
});

test('a worker error fails the build, respawns and drains pending', () => {
  const { workers, clock, client, failed } = setup();
  client.request(wide(100));
  client.request(wide(200));
  workers[0].onerror?.({ message: 'load failed' });
  expect(workers[0].terminated).toBe(true);
  expect(workers).toHaveLength(2);
  expect(failed).toEqual([{ geometry: wide(100), code: 'worker-error', message: 'load failed' }]);
  expect(workers[1].posted.map(p => p.geometry)).toEqual([wide(200)]);
  clock.advance(1999);
  expect(workers).toHaveLength(2);
});

test('paint marks ride along: a marks-only change builds again, the same marks do not', () => {
  const { workers, client, built } = setup();
  const g = wide(100), m1 = [{ near: [0.5, 0.5] as [number, number], seq: 1 }];
  client.request(g);
  const w = workers[0];
  w.ok();
  client.request(g); // same geometry, no marks
  expect(w.posted).toHaveLength(1);
  client.request(g, m1);
  expect(w.posted).toHaveLength(2);
  expect((w.posted[1] as unknown as { marks: unknown }).marks).toEqual(m1);
  w.reply({ id: w.posted[1].id, ok: true, arrangement: {}, snaps: [], cellSymmetries: [], markFaces: [[3]], markNotices: [] });
  expect(built[1].marks).toEqual(m1);
  expect(built[1].markFaces).toEqual([[3]]);
  client.request(g, structuredClone(m1));
  expect(w.posted).toHaveLength(2);
});
