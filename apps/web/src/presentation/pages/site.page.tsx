import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { PAGE_HASH, useLocationHash } from "../hooks/use-location-hash.hook";
import { AboutPage } from "./about.page";
import { AppPage } from "./app.page";
import { LocalPage } from "./local.page";
import { SettingsPage } from "./settings.page";

type Page = "map" | "about" | "settings" | "local";

function pageForHash(hash: string): Page {
  if (hash === PAGE_HASH.about) return "about";
  if (hash === PAGE_HASH.settings) return "settings";
  if (hash === PAGE_HASH.local) return "local";
  return "map";
}

/**
 * The site's pages, picked by the address's hash (ADR 0011): the map, the about page at
 * `#/about`, the settings page at `#/settings`, or the local chat analysis page at `#/local`.
 * The map page stays mounted and is only hidden, so its state (search, zoom) is still there when
 * the reader comes back. `hidden` also takes it out of the Tab order.
 */
export function SitePage() {
  const { t } = useTranslation();
  const page = pageForHash(useLocationHash());
  const map = useRef<HTMLDivElement>(null);
  const aboutPage = useRef<HTMLDivElement>(null);
  const settingsPage = useRef<HTMLDivElement>(null);
  const localPage = useRef<HTMLDivElement>(null);
  // The page shown at the last render, so the focus moves only when the page changes.
  const shown = useRef<Page>(page);

  useEffect(() => {
    document.title =
      page === "about"
        ? t("about.documentTitle")
        : page === "settings"
          ? t("settings.documentTitle")
          : page === "local"
            ? t("local.documentTitle")
            : t("app.title");
    if (shown.current === page) return;
    shown.current = page;
    // The new page's title takes the focus, as after a page load the reader starts at the top.
    const target =
      page === "about"
        ? aboutPage
        : page === "settings"
          ? settingsPage
          : page === "local"
            ? localPage
            : map;
    target.current?.querySelector("h1")?.focus();
  }, [page, t]);

  return (
    <>
      <div ref={map} hidden={page !== "map"}>
        <AppPage />
      </div>
      {page === "about" && (
        <div ref={aboutPage}>
          <AboutPage />
        </div>
      )}
      {page === "settings" && (
        <div ref={settingsPage}>
          <SettingsPage />
        </div>
      )}
      {page === "local" && (
        <div ref={localPage}>
          <LocalPage />
        </div>
      )}
    </>
  );
}
