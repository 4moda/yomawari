import { CLOSE_ZOOM } from "./map-input.service";
import { type MapView, MAX_ZOOM } from "./universe-names.service";

/**
 * The diameter of a system's dot on the universe map at zoom `k`, in screen pixels (ADR 0008):
 * 2 px far out, so crowded regions do not merge into blobs; 4 px from about 3x; and from about 14x
 * growing with the zoom, to 7 px at 24x and 10 px at the maximum (54x).
 */
export function dotSize(k: number): number {
  const near = Math.min(Math.max(2, 1.25 * k), 4);
  return Math.max(near, Math.min(7, (7 * k) / CLOSE_ZOOM), (10 * k) / MAX_ZOOM);
}

/**
 * How far from a dot's centre (in screen pixels) a click still picks its system at zoom `k`: the
 * dot's radius and 10 px more, so 12 px around a 4 px dot.
 */
export function pickRadius(k: number): number {
  return dotSize(k) / 2 + 10;
}

/**
 * The system whose dot is nearest to a click on the universe map, if it is within `pickRadius`
 * screen pixels; otherwise null. `pointer` is in screen pixels from the svg's top-left corner, and
 * `view` is the zoom and the screen area as they are at the click. The points are in the map's box
 * (`universeMap`).
 *
 * A plain scan of every system: about 5,500 k-space systems once per click takes well under a
 * millisecond, so no spatial index is needed.
 */
export function nearestSystem<T extends { x: number; y: number }>(
  view: MapView,
  systems: readonly T[],
  pointer: { x: number; y: number },
): T | null {
  // The pointer in box units, as the svg draws the box ("meet": `area` is what the screen shows).
  const px = view.area.left + pointer.x * view.unit;
  const py = view.area.top + pointer.y * view.unit;
  let nearest: T | null = null;
  let best = pickRadius(view.k) * view.unit; // the radius in box units, compared with the drawn points
  for (const system of systems) {
    const distance = Math.hypot(system.x * view.k + view.x - px, system.y * view.k + view.y - py);
    if (distance <= best) {
      best = distance;
      nearest = system;
    }
  }
  return nearest;
}
