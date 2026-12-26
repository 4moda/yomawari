import { createRoot, hydrateRoot } from "react-dom/client";
import { analytics, configureAnalytics, crashed, loadAdUnit } from "./analytics";
import { GoogleAdsClient } from "./infrastructure/google-ads.client";
import { AdBanner } from "./presentation/molecules/ad-banner.component";
import { AnalyticsNotice } from "./presentation/molecules/analytics-notice.component";
import { AnalyticsProvider } from "./presentation/providers/analytics.provider";
import { showRememberedTheme } from "./presentation/hooks/use-theme.hook";
import { I18nProvider } from "./presentation/providers/i18n.provider";
import "./presentation/styles/global.scss";

// A build-time condition keeps the landing page and its assets out of the desktop bundle.
if (import.meta.env.MODE !== "desktop" && window.location.pathname === "/") {
  const key = "intel-deck.auto-open-map";
  let autoOpen = false;
  try {
    autoOpen = localStorage.getItem(key) === "true";
  } catch {
    // The public page also works with browser storage disabled.
  }
  // Explicit links to Home, Features and FAQ always take precedence.
  if (autoOpen && !window.location.hash) {
    window.location.replace("/map");
  } else {
    // Now, or when the visitor allows it on this page. The page does not wait for it.
    void configureAnalytics();
    analytics?.subscribe(() => void configureAnalytics());
    const { LandingPage } = await import("./presentation/pages/landing.page");
    const root = document.getElementById("root");
    if (root === null) throw new Error("#root element is missing from index.html");
    const ads = new GoogleAdsClient(loadAdUnit, () => analytics?.choice() === "allowed");
    const page = (
      <I18nProvider>
        <AnalyticsProvider analytics={analytics}>
          <LandingPage
            autoOpen={autoOpen}
            saveAutoOpen={(enabled) => {
              localStorage.setItem(key, String(enabled));
            }}
            ad={<AdBanner ads={ads} />}
          />
          <AnalyticsNotice />
        </AnalyticsProvider>
      </I18nProvider>
    );
    if (root.hasChildNodes()) hydrateRoot(root, page, { onUncaughtError: crashed });
    else createRoot(root, { onUncaughtError: crashed }).render(page);
  }
} else {
  showRememberedTheme();
  // A file that no longer loads leaves the page blank too.
  await import("./main").catch(async (error: unknown) => {
    // The session was not read either, so the crash needs the setting first.
    await configureAnalytics();
    crashed(error);
  });
}
