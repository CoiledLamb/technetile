// The bake queue: many requests in one frame run one bake with the latest job; a request after a
// run schedules a new frame; cancel drops the waiting job; a throwing run leaves the queue usable.

import { describe, expect, test, vi } from 'vitest';
import { createBakeQueue } from '../../src/editor/bakeQueue';

// A fake frame scheduler: callbacks wait until the test flushes a frame by hand.
const frameRig = () => {
  let frames: (() => void)[] = [];
  const nextFrame = (fn: () => void) => { frames.push(fn); };
  const flushFrame = () => {
    const due = frames;
    frames = [];
    for (const fn of due) fn();
  };
  const pending = () => frames.length;
  return { nextFrame, flushFrame, pending };
};

describe('createBakeQueue', () => {
  test('requests in one frame run once, with the last job', () => {
    const rig = frameRig();
    const run = vi.fn<(job: number) => void>();
    const q = createBakeQueue(run, rig.nextFrame);
    q.request(1);
    q.request(2);
    q.request(3);
    expect(run).not.toHaveBeenCalled();
    rig.flushFrame();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(3);
  });

  test('a request after a run schedules a new frame', () => {
    const rig = frameRig();
    const run = vi.fn<(job: string) => void>();
    const q = createBakeQueue(run, rig.nextFrame);
    q.request('a');
    rig.flushFrame();
    expect(run).toHaveBeenLastCalledWith('a');
    q.request('b');
    expect(rig.pending()).toBe(1);
    rig.flushFrame();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith('b');
  });

  test('cancel drops the waiting job', () => {
    const rig = frameRig();
    const run = vi.fn<(job: number) => void>();
    const q = createBakeQueue(run, rig.nextFrame);
    q.request(7);
    q.cancel();
    rig.flushFrame();
    expect(run).not.toHaveBeenCalled();
  });

  test('a request after cancel runs in the frame already scheduled', () => {
    const rig = frameRig();
    const run = vi.fn<(job: number) => void>();
    const q = createBakeQueue(run, rig.nextFrame);
    q.request(1);
    q.cancel();
    q.request(2);
    rig.flushFrame();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(2);
  });

  test('run throwing does not wedge the queue', () => {
    const rig = frameRig();
    const run = vi.fn<(job: number) => void>((job) => {
      if (job === 1) throw new Error('bake failed');
    });
    const q = createBakeQueue(run, rig.nextFrame);
    q.request(1);
    expect(() => rig.flushFrame()).toThrow('bake failed');
    q.request(2);
    rig.flushFrame();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith(2);
  });
});
