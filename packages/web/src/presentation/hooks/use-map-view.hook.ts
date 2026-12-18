import { useState } from "react";
import { MAX_ZOOM } from "../../domain/universe-names.service";

const KEY = "yomawari.map-view";

/** Where the map is: the zoom and pan of its layer, in the units of the map's box. */
export interface StoredMapView {
  k: number;
  x: number;
  y: number;
}

// A browser that refuses localStorage, or something else under the key, remembers nothing.
function remembered(): StoredMapView | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (typeof stored !== "object" || stored === null) return null;
    const { k, x, y } = stored as Record<string, unknown>;
    if (typeof k !== "number" || typeof x !== "number" || typeof y !== "number") return null;
    return k > 0 && k <= MAX_ZOOM && Number.isFinite(x) && Number.isFinite(y) ? { k, x, y } : null;
  } catch {
    return null;
  }
}

function remember({ k, x, y }: StoredMapView): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ k, x, y }));
  } catch {
    // Not remembered.
  }
}

/**
 * Where the map was left in this browser, as it was when the caller mounted (null for none), and
 * the function that remembers where it is now.
 */
const ignoreView = () => {};

export function useMapView(persist = true): [StoredMapView | null, (view: StoredMapView) => void] {
  const [left] = useState(() => (persist ? remembered() : null));
  return persist ? [left, remember] : [null, ignoreView];
}
