import { useSyncExternalStore } from "react";

/**
 * The pages' addresses, as hashes (ADR 0011). Intel (the map) is also the page for any other hash,
 * and for none.
 */
export const PAGE_HASH = {
  intel: "#/",
  capsuleers: "#/capsuleers",
  about: "#/about",
  settings: "#/settings",
} as const;

function subscribe(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
  };
}

/** The address's hash (`#/about`, or "" without one), kept up to date as links change it. */
export function useLocationHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash);
}
