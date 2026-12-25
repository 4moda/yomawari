/** Whether this browser's visits may be counted; null until the visitor answers. */
export type AnalyticsChoice = "allowed" | "refused" | null;

/** Counts visits, only while the choice is "allowed" (ADR 0032). */
export interface Analytics {
  readonly choice: () => AnalyticsChoice;
  readonly choose: (choice: "allowed" | "refused") => void;
  /** Forgets the answer: nothing is counted until the visitor is asked again. */
  readonly forget: () => void;
  readonly subscribe: (onChange: () => void) => () => void;
}
