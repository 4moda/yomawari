import { DEFAULT_THEME, type Theme } from "@yomawari/shared/settings";
import { useLayoutEffect } from "react";

const KEY = "yomawari.theme";

/** The color variables follow this attribute (styles/global.scss). */
function show(theme: Theme): void {
  document.documentElement.dataset["theme"] = theme;
}

/**
 * Shows the theme last used in this browser. The settings know the theme only after the login was
 * checked, so without this the page would start in other colors. Call it before the first render.
 */
export function showRememberedTheme(): void {
  let light = false;
  try {
    light = window.localStorage.getItem(KEY) === "light";
  } catch {
    // Browser storage is disabled: the settings bring the theme.
  }
  show(light ? "light" : DEFAULT_THEME);
}

/** Shows and remembers the theme of the settings; while there are none, the page stays as it is. */
export function useTheme(theme: Theme | undefined): void {
  useLayoutEffect(() => {
    if (theme === undefined) return;
    show(theme);
    try {
      window.localStorage.setItem(KEY, theme);
    } catch {
      // Not remembered.
    }
  }, [theme]);
}
