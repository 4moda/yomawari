/** Calls back again and again, also while the tab is in the background (ADR 0015). */
export interface PollTimer {
  /** Calls `tick` every `ms` (the log reader's own pace without it); returns what stops it. */
  start(tick: () => void, ms?: number): () => void;
}
