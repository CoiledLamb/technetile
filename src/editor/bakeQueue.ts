// Coalesces bake requests: any number of requests in one frame run one bake, with the latest job.
// Requests never wait on a bake; the bake runs in a frame the caller's scheduler provides. Pure ES2022, no DOM.

export interface BakeQueue<T> {
  /** Queue a job. Replaces any job still waiting; schedules one frame if none is pending. */
  request(job: T): void;
  /** Drop the waiting job. A frame already scheduled then runs nothing. */
  cancel(): void;
}

export function createBakeQueue<T>(run: (job: T) => void, nextFrame: (fn: () => void) => void): BakeQueue<T> {
  let waiting: { job: T } | null = null;
  let scheduled = false;

  const flush = (): void => {
    scheduled = false;
    const due = waiting;
    waiting = null;
    // State is reset before run, so a throwing run leaves the queue usable; the error surfaces to the frame.
    if (due) run(due.job);
  };

  return {
    request(job: T): void {
      waiting = { job };
      if (!scheduled) {
        scheduled = true;
        nextFrame(flush);
      }
    },
    cancel(): void {
      waiting = null;
    },
  };
}
