import type { Analytics } from "./application/analytics.port";
import { loadMeasurementId } from "./infrastructure/analytics-settings.client";
import { GoogleAnalyticsClient } from "./infrastructure/google-analytics.client";

/** One for the page. The build-time condition leaves it out of the local edition. */
export const analytics: Analytics | null =
  import.meta.env.MODE === "desktop" ? null : new GoogleAnalyticsClient();

let asked = false;

/**
 * For a page that does not read the session, which brings the setting too. Asks the server once,
 * and only after the visitor allowed counting.
 */
export async function configureAnalytics(): Promise<void> {
  if (asked || analytics?.choice() !== "allowed") return;
  asked = true;
  analytics.configure(await loadMeasurementId());
}

/** React's `onUncaughtError`: the page went blank. The console still gets the error. */
export function crashed(error: unknown): void {
  analytics?.countProblem("crash");
  reportError(error);
}
