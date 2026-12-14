import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PAGE_HASH, useLocationHash } from "../hooks/use-location-hash.hook";
import { AboutPage } from "./about.page";
import { AppPage, type AppPageName } from "./app.page";
import { SettingsPage } from "./settings.page";

type View = AppPageName | "about" | "settings";

function viewForHash(hash: string): View {
  if (hash === PAGE_HASH.about) return "about";
  if (hash === PAGE_HASH.settings) return "settings";
  return hash === PAGE_HASH.capsuleers ? "capsuleers" : "intel";
}

const isAppPage = (view: View): view is AppPageName => view === "intel" || view === "capsuleers";

/**
 * The site's pages, picked by the address's hash (ADR 0011): Intel (the map), Capsuleers at
 * `#/capsuleers`, or the about page at `#/about`. At `#/settings` the settings are a dialog over
 * Intel or Capsuleers, whichever was last.
 * Intel and Capsuleers stay mounted and are only hidden, so their state (search, zoom, the Local
 * result) is still there when the reader comes back. `hidden` also takes it out of the Tab order.
 */
export function SitePage() {
  const { t } = useTranslation();
  const view = viewForHash(useLocationHash());
  const about = view === "about";
  // Which of the two is shown, or lies behind the dialog or the about page.
  const [page, setPage] = useState<AppPageName>(isAppPage(view) ? view : "intel");
  if (isAppPage(view) && view !== page) setPage(view);
  const map = useRef<HTMLDivElement>(null);
  const aboutPage = useRef<HTMLDivElement>(null);
  // The view at the last render.
  const shown = useRef<View>(view);
  useEffect(() => {
    document.title =
      view === "about"
        ? t("about.documentTitle")
        : view === "settings"
          ? t("settings.documentTitle")
          : view === "capsuleers"
            ? t("capsuleers.documentTitle")
            : t("app.title");
    const before = shown.current;
    shown.current = view;
    // A history entry of the settings remembers, from its first visit (no state yet), whether
    // the entry before it is Intel's or Capsuleers': back and forward bring the same answer.
    if (view === "settings" && window.history.state === null) {
      window.history.replaceState({ overPage: isAppPage(before) }, "");
    }
    if (before === view) return;
    // The focus moves only when the page changes (the dialog looks after its own): the new
    // page's title takes it, as after a page load the reader starts at the top.
    if ((before === "about") === (view === "about")) return;
    const target = view === "about" ? aboutPage : map;
    target.current?.querySelector("h1")?.focus();
  }, [view, t]);

  // Back, so that the browser's back button does not open the dialog again. Without an entry of
  // a page to go back to (a link or a reload straight to the settings), the address is replaced.
  const closeSettings = useCallback(() => {
    // Already closed, by the browser's back button.
    if (window.location.hash !== PAGE_HASH.settings) return;
    const entry = window.history.state as { readonly overPage?: boolean } | null;
    if (entry?.overPage === true) window.history.back();
    else window.location.replace(PAGE_HASH.intel);
  }, []);

  return (
    <>
      <div ref={map} hidden={about}>
        <AppPage page={page} pasteEnabled={isAppPage(view)} />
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
