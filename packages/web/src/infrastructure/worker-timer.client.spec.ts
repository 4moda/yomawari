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
    const createObjectURL = vi.fn<typeof URL.createObjectURL>(() => "blob:timer");
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const tick = vi.fn();

    const stop = new WorkerPollTimer().start(tick, 7000);
    workers[0]?.onmessage?.();
    stop();

    // The worker's own interval, as asked for.
    const code = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(code.size).toBe("setInterval(() => postMessage(null), 7000);".length);
    expect(tick).toHaveBeenCalledOnce();
    expect(workers[0]?.terminate).toHaveBeenCalledOnce();
  });
});
