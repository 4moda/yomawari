import type { Analytics } from "./application/analytics.port";
import { GoogleAnalyticsClient } from "./infrastructure/google-analytics.client";
import { loadSiteSettings, type SiteSettings } from "./infrastructure/site-settings.client";

/** One for the page. The build-time condition leaves it out of the local edition. */
export const analytics: Analytics | null =
  import.meta.env.MODE === "desktop" ? null : new GoogleAnalyticsClient();

let settings: Promise<SiteSettings> | undefined;

/** Asks the server once, and only after the visitor allowed Google's scripts. */
async function allowedSettings(): Promise<SiteSettings> {
  if (analytics?.choice() !== "allowed") return {};
  return (settings ??= loadSiteSettings());
}

/** For a page that does not read the session, which brings the setting too. */
export async function configureAnalytics(): Promise<void> {
  analytics?.configure((await allowedSettings()).analyticsMeasurementId);
}

/** The ad unit of the home page (ADR 0033), read together with the analytics setting. */
export async function loadAdUnit(): Promise<string | undefined> {
  return (await allowedSettings()).adUnit;
}

/** React's `onUncaughtError`: the page went blank. The console still gets the error. */
export function crashed(error: unknown): void {
  analytics?.countProblem("crash");
  reportError(error);
}
