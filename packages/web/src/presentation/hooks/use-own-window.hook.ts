import { DEFAULT_THEME } from "@yomawari/shared/settings";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PollTimer } from "../../application/poll-timer.port";

/** The first size; the reader can change it. */
const SIZE = { width: 360, height: 640 };

/** How often the page looks whether the window is still there. */
export const CLOSED_CHECK_MS = 1_000;

/** What is used of Document Picture-in-Picture, which TypeScript's DOM types do not have. */
interface PictureInPicture {
  requestWindow(size: typeof SIZE): Promise<Window>;
}

/**
 * A small window that stays in front (Document Picture-in-Picture, one per tab), or an ordinary
 * popup where the browser has none; null when the browser opens neither.
 */
async function request(isActive: () => boolean): Promise<Window | null> {
  const { documentPictureInPicture } = window as { documentPictureInPicture?: PictureInPicture };
  const small = await documentPictureInPicture?.requestWindow(SIZE).catch(() => null);
  if (small) return small;
  if (!isActive()) return null;
  const popup = window.open(
    "",
    "",
    `popup,width=${String(SIZE.width)},height=${String(SIZE.height)}`,
  );
  // An empty popup starts in quirks mode, where the styles would act differently. Writing a
  // doctype is the only way to change that without loading a page of our own into it.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  popup?.document.write("<!doctype html>");
  popup?.document.close();
  return popup;
}

/** The text of a style sheet's rules; none for one of another origin, which cannot be read. */
function rulesOf(sheet: CSSStyleSheet): string {
  try {
    return [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
  } catch {
    return "";
  }
}

/** The colors follow this attribute of <html> (use-theme.hook.ts). */
function copyTheme({ document: target }: Window): void {
  target.documentElement.dataset["theme"] =
    document.documentElement.dataset["theme"] ?? DEFAULT_THEME;
}

/**
 * The new window is empty: it gets the page's title, language, theme and styles. The rules are copied, not
 * linked, so that the window needs no request and is never seen unstyled.
 */
function prepare({ document: target }: Window, title: string): void {
  target.title = title;
  target.documentElement.lang = document.documentElement.lang;
  const style = target.createElement("style");
  style.textContent = [...document.styleSheets].map(rulesOf).join("\n");
  target.head.append(style);
}

/**
 * The timer of a poll that may also go on while the tab is hidden, where a page's own timers are
 * slowed to as little as one a minute: then it is set on `background` (a worker's timer, for
 * alerts), or without one on `ownWindow`'s. A minimized window's timers are slowed too, so a
 * visible tab does not use them.
 */
export function pollTimer(
  ownWindow: Window | null,
  run: () => void,
  background: PollTimer | null = null,
) {
  // Stops the pending run; null while there is none.
  let stop: (() => void) | null = null;
  let due = 0;

  const cancel = () => {
    stop?.();
    stop = null;
  };
  const once = () => {
    cancel();
    run();
  };
  const start = (ms: number) => {
    cancel();
    due = Date.now() + ms;
    if (document.hidden && background !== null) {
      stop = background.start(once, ms);
      return;
    }
    const host = document.hidden && ownWindow !== null ? ownWindow : window;
    const id = host.setTimeout(once, ms);
    stop = () => {
      host.clearTimeout(id);
    };
  };
  return {
    start,
    cancel,
    /** Whether anyone is there to see (or hear) the answers. */
    wanted: () => background !== null || ownWindow !== null || !document.hidden,
    pending: () => stop !== null,
    /** After the tab is hidden or shown: a pending run moves to the timers that now fit. */
    move: () => {
      if (stop !== null) start(Math.max(0, due - Date.now()));
    },
  };
}

/**
 * A second window of this page, to draw into with a portal. `window` is null while there is none,
 * also after the reader closed it. It is closed with the page.
 */
export function useOwnWindow(title: string) {
  const [own, setOwn] = useState<Window | null>(null);
  const opening = useRef(false);
  const owner = useRef<symbol | null>(null);
  // A returned window may exist before React has adopted it and installed its cleanup.
  const awaitingAdoption = useRef<Window | null>(null);

  useLayoutEffect(() => {
    const enter = () => {
      owner.current ??= Symbol();
    };
    enter();
    const leave = () => {
      owner.current = null;
      awaitingAdoption.current?.close();
      awaitingAdoption.current = null;
    };
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", enter);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", enter);
      leave();
    };
  }, []);

  /** Only from a click: browsers open no window otherwise. False when none opened. */
  const open = useCallback(async () => {
    if (opening.current) return true;
    opening.current = true;
    const token = owner.current;
    const isActive = () => token !== null && owner.current === token;
    const opened = await request(isActive);
    opening.current = false;
    if (opened === null) return false;
    if (!isActive()) {
      opened.close();
      return false;
    }
    awaitingAdoption.current = opened;
    prepare(opened, title);
    copyTheme(opened);
    setOwn(opened);
    return true;
  }, [title]);
  const close = useCallback(() => {
    setOwn(null);
  }, []);

  useEffect(() => {
    if (own === null) return;
    if (awaitingAdoption.current === own) awaitingAdoption.current = null;
    // A popup stays open when its opener goes (a reload, another address): close it.
    const leave = () => {
      own.close();
    };
    own.addEventListener("pagehide", close);
    window.addEventListener("pagehide", leave);
    // The theme can change while the window is open.
    const themes = new MutationObserver(() => {
      copyTheme(own);
    });
    themes.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    // In case the window goes without a pagehide: what it showed would stop being updated.
    const check = setInterval(() => {
      if (own.closed) close();
    }, CLOSED_CHECK_MS);
    return () => {
      clearInterval(check);
      themes.disconnect();
      own.removeEventListener("pagehide", close);
      window.removeEventListener("pagehide", leave);
      own.close();
    };
  }, [own, close]);

  return { window: own, open, close };
}
