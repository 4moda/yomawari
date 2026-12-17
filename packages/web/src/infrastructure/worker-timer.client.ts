import type { PollTimer } from "../application/poll-timer.port";

/** How often the logs are read. */
const POLL_MS = 2000;

/**
 * A timer in a Web Worker: the browser slows a background page's own timers to once a minute,
 * but not a worker's (ADR 0015).
 */
export class WorkerPollTimer implements PollTimer {
  start(tick: () => void, ms = POLL_MS): () => void {
    const code = `setInterval(() => postMessage(null), ${String(ms)});`;
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = () => {
      tick();
    };
    return () => {
      worker.terminate();
    };
  }
}
