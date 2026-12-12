/** Where a card goes, as CSS offsets from the edges of its frame, in pixels. */
export type CardPlacement = ({ left: number } | { right: number }) &
  ({ top: number } | { bottom: number });

/** The space between the point and the card. */
const GAP = 24;

/**
 * Beside `point`, on the side of the frame with more room, growing towards its middle, so that the
 * card needs no measuring to stay inside. A point outside the frame counts as on its edge.
 */
export function placeCard(
  point: { x: number; y: number },
  frame: { width: number; height: number },
): CardPlacement {
  const x = Math.min(Math.max(point.x, 0), frame.width);
  const y = Math.min(Math.max(point.y, 0), frame.height);
  return {
    ...(x > frame.width / 2 ? { right: frame.width - x + GAP } : { left: x + GAP }),
    ...(y > frame.height / 2
      ? { bottom: Math.max(frame.height - y - GAP, 8) }
      : { top: Math.max(y - GAP, 8) }),
  };
}
