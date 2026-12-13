import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { PAGE_HASH, useLocationHash } from "../hooks/use-location-hash.hook";
import { AboutPage } from "./about.page";
import { AppPage } from "./app.page";
import { SettingsPage } from "./settings.page";

type View = "map" | "about" | "settings";

function viewForHash(hash: string): View {
  if (hash === PAGE_HASH.about) return "about";
  if (hash === PAGE_HASH.settings) return "settings";
  return "map";
}

/**
 * The site's pages, picked by the address's hash (ADR 0011): the map, or the about page at
 * `#/about`. At `#/settings` the settings are a dialog over the map.
 * The map page stays mounted and is only hidden, so its state (search, zoom, the Local panel) is
 * still there when the reader comes back. `hidden` also takes it out of the Tab order.
 */
export function SitePage() {
  const { t } = useTranslation();
  const view = viewForHash(useLocationHash());
  const about = view === "about";
  const map = useRef<HTMLDivElement>(null);
  const aboutPage = useRef<HTMLDivElement>(null);
  // The view at the last render.
  const shown = useRef<View>(view);
  // True when the settings were opened over the map here, so the history entry before is the map's.
  const openedOverMap = useRef(false);

  useEffect(() => {
    document.title =
      view === "about"
        ? t("about.documentTitle")
        : view === "settings"
          ? t("settings.documentTitle")
          : t("app.title");
    const before = shown.current;
    if (before === view) return;
    shown.current = view;
    openedOverMap.current = view === "settings" && before === "map";
    // The focus moves only when the page changes (the dialog looks after its own): the new
    // page's title takes it, as after a page load the reader starts at the top.
    if ((before === "about") === (view === "about")) return;
    const target = view === "about" ? aboutPage : map;
    target.current?.querySelector("h1")?.focus();
  }, [view, t]);

  // Back, so that the browser's back button does not open the dialog again. Without an entry of
  // the map to go back to (a link or a reload straight to the settings), the address is replaced.
  const closeSettings = useCallback(() => {
    // Already closed, by the browser's back button.
    if (window.location.hash !== PAGE_HASH.settings) return;
    if (openedOverMap.current) window.history.back();
    else window.location.replace(PAGE_HASH.map);
  }, []);

  return (
    <>
      <div ref={map} hidden={about}>
        <AppPage />
      </div>
      {about && (
        <div ref={aboutPage}>
          <AboutPage />
        </div>
      )}
      <SettingsPage open={view === "settings"} onClose={closeSettings} />
    </>
  );
}
