import type { Analytics } from "./application/analytics.port";
import { GoogleAnalyticsClient } from "./infrastructure/google-analytics.client";
import { loadSiteSettings, type SiteSettings } from "./infrastructure/site-settings.client";

/** One for the page. The build-time condition leaves it out of the local edition. */
export const analytics: Analytics | null =
  import.meta.env.MODE === "desktop" ? null : new GoogleAnalyticsClient();

let settings: Promise<SiteSettings> | undefined;

/** Asks the server once for the page. */
function siteSettings(): Promise<SiteSettings> {
  return (settings ??= loadSiteSettings());
}

/**
 * For a page that does not read the session, which brings the setting too. Only after the visitor
 * allowed counting.
 */
export async function configureAnalytics(): Promise<void> {
  if (analytics?.choice() !== "allowed") return;
  analytics.configure((await siteSettings()).analyticsMeasurementId);
}

/** The ad unit of the home page (ADR 0033). */
export async function loadAdUnit(): Promise<string | undefined> {
  return (await siteSettings()).adUnit;
}

/** React's `onUncaughtError`: the page went blank. The console still gets the error. */
export function crashed(error: unknown): void {
  analytics?.countProblem("crash");
  reportError(error);
}
