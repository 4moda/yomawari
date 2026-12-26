/** Whether this browser's visits may be counted and the ad of the home page may be personalized
 * (ADR 0033); null until the visitor answers. */
export type AnalyticsChoice = "allowed" | "refused" | null;

/** The steps of a new user, then which features are used. By name only, without any detail.
 * Never rename one: Google keeps the old counts under the old name. */
export type AnalyticsAction =
  | "login"
  | "accept_terms"
  | "connect_chat_logs"
  | "add_intel_channel"
  | "open_settings"
  | "set_destination"
  | "open_feed_window";

/** What failed for the user and the server cannot see. By name only: a message may hold names. */
export type AnalyticsProblem =
  "crash" | "map_load" | "kills_load" | "chat_logs_read" | "unsupported_browser";

/** Counts visits, only while the choice is "allowed" (ADR 0032). */
export interface Analytics {
  /** The site's setting from the server. Nothing is sent before it, nor when the site has none. */
  readonly configure: (measurementId: string | undefined) => void;
  readonly choice: () => AnalyticsChoice;
  readonly choose: (choice: "allowed" | "refused") => void;
  /** Forgets the answer: nothing is counted until the visitor is asked again. */
  readonly forget: () => void;
  readonly count: (action: AnalyticsAction) => void;
  /** Counted once for each problem until the page is loaded again. */
  readonly countProblem: (problem: AnalyticsProblem) => void;
  readonly subscribe: (onChange: () => void) => () => void;
}
