import { useCallback, useEffect, useRef, useState } from "react";

/** The first size; the reader can change it. */
const SIZE = { width: 360, height: 640 };

/** What is used of Document Picture-in-Picture, which TypeScript's DOM types do not have. */
interface PictureInPicture {
  requestWindow(size: typeof SIZE): Promise<Window>;
}

/**
 * A small window that stays in front (Document Picture-in-Picture, one per tab), or an ordinary
 * popup where the browser has none; null when the browser opens neither.
 */
async function request(): Promise<Window | null> {
  const { documentPictureInPicture } = window as { documentPictureInPicture?: PictureInPicture };
  const small = await documentPictureInPicture?.requestWindow(SIZE).catch(() => null);
  if (small) return small;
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

/**
 * The new window is empty: it gets the page's title, language and styles. The rules are copied, not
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
 * A second window of this page, to draw into with a portal. `window` is null while there is none,
 * also after the reader closed it. It is closed with the page.
 */
export function useOwnWindow(title: string) {
  const [own, setOwn] = useState<Window | null>(null);
  const opening = useRef(false);

  /** Only from a click: browsers open no window otherwise. False when none opened. */
  const open = useCallback(async () => {
    if (opening.current) return true;
    opening.current = true;
    const opened = await request();
    opening.current = false;
    if (opened === null) return false;
    prepare(opened, title);
    setOwn(opened);
    return true;
  }, [title]);
  const close = useCallback(() => {
    setOwn(null);
  }, []);

  useEffect(() => {
    if (own === null) return;
    // A popup stays open when its opener goes (a reload, another address): close it.
    const leave = () => {
      own.close();
    };
    own.addEventListener("pagehide", close);
    window.addEventListener("pagehide", leave);
    return () => {
      own.removeEventListener("pagehide", close);
      window.removeEventListener("pagehide", leave);
      own.close();
    };
  }, [own, close]);

  return { window: own, open, close };
}
