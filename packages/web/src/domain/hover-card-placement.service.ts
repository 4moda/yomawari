/** The point a card belongs to, and the frame it must stay in, both in pixels. */
export interface CardAnchor {
  readonly point: { readonly x: number; readonly y: number };
  readonly frame: { readonly width: number; readonly height: number };
}

/** The space between the point and the card. */
const GAP = 24;
/** The least space between the card and the frame's edge. */
const MARGIN = 8;

/**
 * Where a card of the measured size `card` goes: beside the point, on the side with more room,
 * growing towards the middle, then moved back inside the frame on both axes. A point outside the
 * frame counts as on its edge. A card larger than the frame starts at its top left.
 */
export function placeCard(
  { point, frame }: CardAnchor,
  card: { readonly width: number; readonly height: number },
): { left: number; top: number } {
  const x = Math.min(Math.max(point.x, 0), frame.width);
  const y = Math.min(Math.max(point.y, 0), frame.height);
  const left = x > frame.width / 2 ? x - GAP - card.width : x + GAP;
  const top = y > frame.height / 2 ? y + GAP - card.height : y - GAP;
  return {
    left: within(left, card.width, frame.width),
    top: within(top, card.height, frame.height),
  };
}

function within(start: number, size: number, room: number): number {
  return Math.max(Math.min(start, room - size - MARGIN), MARGIN);
}
