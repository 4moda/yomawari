import { useSyncExternalStore } from "react";

/** Too narrow for two columns side by side. The same width is in split-view.module.scss. */
const NARROW = "(max-width: 799px)";

// Without matchMedia, the window counts as wide.
function subscribe(onChange: () => void): () => void {
  if (typeof matchMedia !== "function") return () => {};
  const query = matchMedia(NARROW);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
}

function isNarrow(): boolean {
  return typeof matchMedia === "function" && matchMedia(NARROW).matches;
}

/** Whether the window is narrower than 800 px, kept up to date. */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(subscribe, isNarrow);
}
