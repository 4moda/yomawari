import type { SystemId } from "../../shared-kernel/system-id.value";
import type { SolarSystem } from "./solar-system.entity";

/** The drawing area in screen units. `padding` is kept free on every side. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly padding: number;
}

/** A system's place on the screen. Screen y grows downwards. */
export interface MapPoint {
  readonly systemId: SystemId;
  readonly x: number;
  readonly y: number;
}

export interface ProjectedMap {
  /** Screen units per SDE `position2D` unit. 1 when all systems share one point. */
  readonly scale: number;
  readonly points: readonly MapPoint[];
}

/**
 * The y flip: SDE `position2D` y grows to the north (upwards on the in-game map), and screen y grows
 * downwards. Checked with the SDE coordinates (build 3772124) of systems whose place on the
 * in-game map is known, not with a screenshot: 3T7-M8 in Deklein (top of the map) has y = +4.5e17
 * and 1DQ1-A in Delve (bottom left) has y = -3.9e17. x grows to the east and is not flipped: Hek
 * (east of Jita) has a larger x than Jita, Dodixie (west) a smaller one.
 */
const Y_DIRECTION: -1 | 1 = -1;

/** Fits systems' `position2D` into a viewport, keeping the aspect ratio. Pure math, no drawing. */
export class MapProjection {
  /** Throws RangeError unless the drawing area left inside the padding is larger than 0. */
  constructor(private readonly viewport: Viewport) {
    const { width, height, padding } = viewport;
    const finite = [width, height, padding].every((value) => Number.isFinite(value));
    if (!finite || padding < 0 || width - 2 * padding <= 0 || height - 2 * padding <= 0) {
      throw new RangeError(
        `Viewport ${String(width)}x${String(height)} with padding ${String(padding)} leaves no room to draw`,
      );
    }
  }

  /**
   * The bounding box of the systems is scaled to fit inside the padding and centred, so the axis
   * with room left over gets equal margins. A single point, or systems that share one x or one y,
   * are centred on that axis. Systems without a `position2D` (J-space) get no point.
   */
  project(systems: readonly SolarSystem[]): ProjectedMap {
    const placed = systems.flatMap((s) =>
      s.position2D === null ? [] : [{ id: s.id, ...s.position2D }],
    );
    if (placed.length === 0) return { scale: 1, points: [] };
    const xs = placed.map((s) => s.x);
    const ys = placed.map((s) => s.y);
    const [minX, maxX] = [Math.min(...xs), Math.max(...xs)];
    const [minY, maxY] = [Math.min(...ys), Math.max(...ys)];
    const spanX = maxX - minX;
    const spanY = maxY - minY;

    const { width, height, padding } = this.viewport;
    // An axis without span puts no limit on the scale.
    const scales = [
      spanX > 0 ? (width - 2 * padding) / spanX : Infinity,
      spanY > 0 ? (height - 2 * padding) / spanY : Infinity,
    ];
    const fitted = Math.min(...scales);
    const scale = Number.isFinite(fitted) ? fitted : 1;

    // The scaled box starts here, so the leftover room is split evenly on both sides.
    const left = (width - spanX * scale) / 2;
    const top = (height - spanY * scale) / 2;
    // The top edge of the box is maxY when y is flipped, minY when it is not.
    const topY = Y_DIRECTION < 0 ? maxY : minY;
    return {
      scale,
      points: placed.map((s) => ({
        systemId: s.id,
        x: left + (s.x - minX) * scale,
        y: top + Y_DIRECTION * (s.y - topY) * scale,
      })),
    };
  }
}
