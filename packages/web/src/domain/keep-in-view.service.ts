import type { MapView } from "./universe-names.service";

/** How far inside the map's edges a kept point stays, in screen pixels: room for its ring. */
const MARGIN = 24;

type Screen = Pick<MapView, "area" | "unit">;

/**
 * How far to move the map, in box units, so that a `point` that was in sight stays in sight when the
 * map changes size from `before` to `after`: just enough, and not at all when it is still clear of
 * the edges or was out of sight already. A point that was nearer an edge than `MARGIN` keeps the
 * distance it had. `point` is where it is in the box, after the zoom.
 */
export function panToKeep(
  point: { x: number; y: number },
  before: Screen,
  after: Screen,
): { x: number; y: number } {
  // One axis: `from` and `length` are the edges of what the screen shows, in box units.
  const axis = (at: number, from: [number, number], to: [number, number]): number => {
    const low = (at - from[0]) / before.unit;
    const high = (from[0] + from[1] - at) / before.unit;
    if (low < 0 || high < 0) return 0;
    const least = to[0] + Math.min(low, MARGIN) * after.unit;
    const most = to[0] + to[1] - Math.min(high, MARGIN) * after.unit;
    return Math.min(Math.max(at, least), most) - at;
  };
  const still = { x: 0, y: 0 };
  const x = axis(
    point.x,
    [before.area.left, before.area.width],
    [after.area.left, after.area.width],
  );
  const y = axis(
    point.y,
    [before.area.top, before.area.height],
    [after.area.top, after.area.height],
  );
  // Out of sight on either axis: leave the map where the user put it.
  const inSight =
    point.x >= before.area.left &&
    point.x <= before.area.left + before.area.width &&
    point.y >= before.area.top &&
    point.y <= before.area.top + before.area.height;
  return inSight ? { x, y } : still;
}
