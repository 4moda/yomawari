/** Calls back again and again, also while the tab is in the background (ADR 0015). */
export interface PollTimer {
  /** Returns the function that stops it. */
  start(tick: () => void): () => void;
}
