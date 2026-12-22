import { fitUnit, MAX_ZOOM, screenArea, SYSTEM_NAMES_FROM } from "./universe-names.service";

/** One press of a zoom button, and one notch of a mouse wheel. */
export const ZOOM_STEP = 1.5;
/** How long a zoom by a button, a wheel notch or the search glides, in ms. */
export const GLIDE_MS = 200;
/**
 * The zoom the map goes to by itself: for a found system, the reset, and following from far out.
 * Two steps past where the system names start.
 */
export const CLOSE_ZOOM = 24;
/** Where the map starts: two steps in from the whole universe. */
export const FIRST_ZOOM = ZOOM_STEP ** 2;
/** A drag that moves the map farther than this (screen pixels) stops following the character. */
export const UNFOLLOW_DRAG = 4;

export interface MapTransform {
  k: number;
  x: number;
  y: number;
}

export interface MapSize {
  width: number;
  height: number;
}

export type MapPoint = readonly [number, number];

/** Minimal shape of a wheel event needed to compute notches and zoom delta. */
export interface WheelInput {
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
}

/** Whether the map opened following the character before any user zoom occurred. */
export type FollowOpening = "fresh" | "zoomed" | "done";

/** Notches of a mouse wheel in a wheel event: 100 px, 3 lines (Firefox) or a page each. */
export function wheelNotches(event: WheelInput): number {
  return -event.deltaY / (event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 100);
}

/**
 * Whole mouse-wheel notches in a wheel event: a notch of 125 px or 111 px (Windows display scaling,
 * browser zoom) is still one. 0 for a pinch (ctrlKey) and for a trackpad's small steps (under half
 * a notch).
 */
export function wheelSteps(event: WheelInput): number {
  const notches = wheelNotches(event);
  if (event.ctrlKey || Math.abs(notches) < 0.5) return 0;
  return Math.sign(notches) * Math.max(1, Math.round(Math.abs(notches)));
}

/**
 * The wheel's zoom for d3-zoom (`wheelDelta`, as a power of 2): one notch is one button press
 * (`ZOOM_STEP`). A pinch and a trackpad's small steps keep d3-zoom's default rate: scaled up as
 * much, they would race.
 */
export function wheelDelta(event: WheelInput): number {
  const steps = wheelSteps(event);
  if (steps !== 0) return steps * Math.log2(ZOOM_STEP);
  const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
  return -event.deltaY * unit * (event.ctrlKey ? 10 : 1);
}

/** Clamps a zoom scale to `[min, max]`. */
export function clampZoom(k: number, min: number, max: number): number {
  return Math.min(Math.max(k, min), max);
}

/** Initial transform: `FIRST_ZOOM` centred on the middle of the universe box. */
export function firstTransform(box: MapSize): MapTransform {
  const out = (1 - FIRST_ZOOM) / 2;
  return { k: FIRST_ZOOM, x: box.width * out, y: box.height * out };
}

/** Transform that places `target` (box units) at the middle of `box` at zoom `k`. */
export function centreTransform(
  box: MapSize,
  target: { x: number; y: number },
  k: number,
): MapTransform {
  return { k, x: box.width / 2 - target.x * k, y: box.height / 2 - target.y * k };
}

/**
 * Next transform after zooming `from` by `factor` around `point` (box units), clamped to
 * `scaleExtent`.
 */
export function zoomAround(
  from: MapTransform,
  factor: number,
  point: MapPoint,
  scaleExtent: MapPoint,
): MapTransform {
  const x = (point[0] - from.x) / from.k;
  const y = (point[1] - from.y) / from.k;
  const k = clampZoom(from.k * factor, scaleExtent[0], scaleExtent[1]);
  return { k, x: point[0] - x * k, y: point[1] - y * k };
}

/**
 * Transform keeping the same picture around the middle of `box` when the base unit changes from
 * `beforeUnit` to `nextUnit`.
 */
export function refitTransform(
  from: MapTransform,
  box: MapSize,
  beforeUnit: number,
  nextUnit: number,
): MapTransform {
  const by = nextUnit / beforeUnit;
  return {
    k: from.k * by,
    x: box.width / 2 + (from.x - box.width / 2) * by,
    y: box.height / 2 + (from.y - box.height / 2) * by,
  };
}

/**
 * Visible area, pan extent, and zoom bounds for a map framed at `unit` box units per screen pixel.
 * Returns null when the screen has no size.
 */
export function frameBounds(
  box: MapSize,
  screen: MapSize,
  unit: number,
): {
  area: { left: number; top: number; width: number; height: number };
  extent: [[number, number], [number, number]];
  scaleExtent: [number, number];
} | null {
  if (screen.width === 0 || screen.height === 0) return null;
  const { area } = screenArea(box, screen, unit);
  return {
    area,
    extent: [
      [Math.max(area.left, 0), Math.max(area.top, 0)],
      [Math.min(area.left + area.width, box.width), Math.min(area.top + area.height, box.height)],
    ],
    scaleExtent: [Math.min(1, unit / fitUnit(box, screen)), MAX_ZOOM],
  };
}

/** Whether a drag from `startedAt` to `current` moved far enough to stop following the player. */
export function crossedUnfollowDrag(
  startedAt: { x: number; y: number },
  current: { x: number; y: number },
  unit: number,
): boolean {
  return Math.hypot(current.x - startedAt.x, current.y - startedAt.y) > UNFOLLOW_DRAG * unit;
}

/**
 * Where a new zoom step starts from: the target of an active non-coast zoom glide (so rapid wheel
 * notches add up), or the map's current transform (at rest, or while coasting after a drag).
 */
export function glideOrigin(
  current: MapTransform,
  activeGlide: { transform: MapTransform; coast: boolean } | null,
): MapTransform {
  return activeGlide !== null && !activeGlide.coast ? activeGlide.transform : current;
}

/**
 * The zoom level used when following the player: keeps the current zoom once the user zoomed
 * before first locate or is already in system-name range; otherwise zooms to `CLOSE_ZOOM`.
 */
export function followZoom(currentZoom: number, opening: FollowOpening): number {
  const keeps =
    opening === "zoomed" || (opening === "done" && currentZoom > SYSTEM_NAMES_FROM - 1e-3);
  return keeps ? currentZoom : CLOSE_ZOOM;
}
