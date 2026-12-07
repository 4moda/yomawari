import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { PAGE_HASH, useLocationHash } from "../hooks/use-location-hash.hook";
import { AboutPage } from "./about.page";
import { AppPage } from "./app.page";

/**
 * The site's pages, picked by the address's hash (ADR 0011): the map, or the about page at
 * `#/about`. The map page stays mounted and is only hidden, so its state (search, zoom) is
 * still there when the reader comes back. `hidden` also takes it out of the Tab order.
 */
export function SitePage() {
  const { t } = useTranslation();
  const about = useLocationHash() === PAGE_HASH.about;
  const map = useRef<HTMLDivElement>(null);
  const aboutPage = useRef<HTMLDivElement>(null);
  // The page shown at the last render, so the focus moves only when the page changes.
  const shown = useRef(about);

  useEffect(() => {
    document.title = about ? t("about.documentTitle") : t("app.title");
    if (shown.current === about) return;
    shown.current = about;
    // The new page's title takes the focus, as after a page load the reader starts at the top.
    (about ? aboutPage : map).current?.querySelector("h1")?.focus();
  }, [about, t]);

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
    </>
  );
}
