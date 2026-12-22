/**
 * A little inertia after a drag on the universe map (ADR 0008): the map coasts on at the speed of
 * the release and slows down exponentially, with this time constant (ms). The glide takes four of
 * them (98% of the way), and starts only above a small speed (screen pixels per ms).
 */
export const COAST_TAU = 100;
export const COAST_MS = 4 * COAST_TAU;
/** Window of recent drag moves (ms) kept to estimate release speed for inertia. */
export const DRAG_HISTORY_MS = 100;
const COAST_MIN_SPEED = 0.3;
const COAST_MIN_TIME = 10;

/** The exponential slowing down as an easing, scaled to end at 1; it starts at the release speed. */
export function easeCoast(t: number): number {
  return (1 - Math.exp(-4 * t)) / (1 - Math.exp(-4));
}

/** A move of a drag: when (ms) and the zoom's translate and scale after it. */
export interface DragMove {
  time: number;
  x: number;
  y: number;
  k: number;
}

/** Keeps drag moves within `DRAG_HISTORY_MS` of `next` and appends `next`. */
export function recordDragMove(moves: readonly DragMove[], next: DragMove): DragMove[] {
  return [...moves.filter((move) => next.time - move.time <= DRAG_HISTORY_MS), next];
}

/**
 * How far (in the translate's units) a drag released at `now` coasts on, from its moves in the
 * last `DRAG_HISTORY_MS` ms; or null when it was slower than `COAST_MIN_SPEED`, held still before
 * the release, too brief to measure, or zoomed (a pinch). `unit` is the translate's units per
 * screen pixel.
 */
export function coastBy(
  moves: readonly DragMove[],
  now: number,
  unit: number,
): { x: number; y: number } | null {
  if (!(unit > 0) || !Number.isFinite(unit)) return null;
  const recent = moves.filter((move) => now - move.time <= DRAG_HISTORY_MS);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (first === undefined || last === undefined || now - last.time > 50) return null;
  const time = last.time - first.time;
  if (!(time >= COAST_MIN_TIME) || recent.some((move) => move.k !== first.k)) return null;
  const vx = (last.x - first.x) / time;
  const vy = (last.y - first.y) / time;
  const speed = Math.hypot(vx, vy);
  if (!(speed >= COAST_MIN_SPEED * unit) || !Number.isFinite(speed)) return null;
  // The way an exponential slowing down from (vx, vy) goes in COAST_MS.
  const way = COAST_TAU * (1 - Math.exp(-4));
  return { x: vx * way, y: vy * way };
}
