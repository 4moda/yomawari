import type { MapView } from "./universe-names.service";

/** How far from a dot (in screen pixels) a click still picks its system. */
export const PICK_RADIUS = 12;

/**
 * The system whose dot is nearest to a click on the universe map, if it is within `PICK_RADIUS`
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
  let best = PICK_RADIUS * view.unit; // the radius in box units, compared with the drawn points
  for (const system of systems) {
    const distance = Math.hypot(system.x * view.k + view.x - px, system.y * view.k + view.y - py);
    if (distance <= best) {
      best = distance;
      nearest = system;
    }
  }
  return nearest;
}
