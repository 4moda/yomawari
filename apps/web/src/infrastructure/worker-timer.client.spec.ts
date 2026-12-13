import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkerPollTimer } from "./worker-timer.client";

describe("WorkerPollTimer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ticks on each message of its worker, and ends the worker on stop", () => {
    const workers: { onmessage: (() => void) | null; terminate: () => void }[] = [];
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: (() => void) | null = null;
        terminate = vi.fn();
        constructor() {
          workers.push(this);
        }
      },
    );
    // jsdom has neither.
    URL.createObjectURL = vi.fn(() => "blob:timer");
    URL.revokeObjectURL = vi.fn();
    const tick = vi.fn();

    const stop = new WorkerPollTimer().start(tick);
    workers[0]?.onmessage?.();
    stop();

    expect(tick).toHaveBeenCalledOnce();
    expect(workers[0]?.terminate).toHaveBeenCalledOnce();
  });
});
