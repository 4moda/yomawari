import type { Analytics } from "./application/analytics.port";
import { GoogleAnalyticsClient } from "./infrastructure/google-analytics.client";

/** Public: it is in every page that sends data. */
const MEASUREMENT_ID = "G-KMFLQG69NS";
const PUBLIC_HOST = "intel.evetool.space";

/** One for the page. The build-time condition leaves it out of the local edition. */
export const analytics: Analytics | null =
  import.meta.env.MODE === "desktop"
    ? null
    : new GoogleAnalyticsClient(MEASUREMENT_ID, window.location.hostname === PUBLIC_HOST);

/** React's `onUncaughtError`: the page went blank. The console still gets the error. */
export function crashed(error: unknown): void {
  analytics?.countProblem("crash");
  reportError(error);
}
