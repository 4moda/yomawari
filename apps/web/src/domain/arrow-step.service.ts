/** A direction of an arrow key on the screen (y points down). */
export type ArrowDirection = "up" | "down" | "left" | "right";

/** A system's point on the screen. */
export interface ScreenPoint {
  id: number;
  x: number;
  y: number;
}

const UNIT: Record<ArrowDirection, [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

/**
 * The system an arrow key moves to: the nearest one inside a 90° cone around the arrow's
 * direction (at most 45° to either side). Ties go to the smaller id. Returns null when the cone
 * is empty. In a dense cluster a system may lie just outside every cone from its neighbours, so it
 * can be hard to reach at 1x; zooming in spreads the cluster and helps.
 */
export function stepInDirection(
  from: ScreenPoint,
  others: readonly ScreenPoint[],
  direction: ArrowDirection,
): number | null {
  const [dx, dy] = UNIT[direction];
  let best: { id: number; distance: number } | null = null;
  for (const { id, x, y } of others) {
    if (id === from.id) continue;
    // How far the point lies along the arrow, and how far to its side.
    const along = (x - from.x) * dx + (y - from.y) * dy;
    const across = Math.abs((x - from.x) * dy - (y - from.y) * dx);
    if (along <= 0 || across > along) continue;
    const distance = Math.hypot(x - from.x, y - from.y);
    if (best === null || distance < best.distance || (distance === best.distance && id < best.id)) {
      best = { id, distance };
    }
  }
  return best?.id ?? null;
}
