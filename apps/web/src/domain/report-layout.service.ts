import { newestAt, newestEnemies, type Report } from "./report.value";
import type { MapView } from "./universe-names.service";

/** Below this zoom a report is only a coloured dot. */
export const REPORT_DETAIL_FROM = 4;
/** The most markers that move at once: the ones on screen with the newest enemies. */
export const ORBITS_MAX = 20;

/** A report at its system's point in the map's box. */
export interface PlacedReport {
  readonly report: Report;
  readonly x: number;
  readonly y: number;
  /** Whether icons and the label show (zoomed in enough). */
  readonly detailed: boolean;
  /** Whether the icons circle the system. */
  readonly orbiting: boolean;
}

/**
 * The reports to draw in `view`, as it was when the last zoom or pan ended. A system not on the map
 * (J-space) has no marker. The newest get the moving slots, but the result is in the order of the
 * system ids: a new order would move the elements on the page, which starts their movement again.
 */
export function placeReports(
  view: MapView,
  systems: ReadonlyMap<number, { x: number; y: number }>,
  reports: readonly Report[],
): PlacedReport[] {
  const detailed = view.k >= REPORT_DETAIL_FROM;
  let orbits = 0;
  return [...reports]
    .sort((a, b) => newestAt(b) - newestAt(a))
    .flatMap((report): PlacedReport[] => {
      const system = systems.get(report.systemId);
      if (system === undefined) return [];
      const orbiting =
        detailed && newestEnemies(report) !== null && orbits < ORBITS_MAX && onScreen(view, system);
      if (orbiting) orbits += 1;
      return [{ report, x: system.x, y: system.y, detailed, orbiting }];
    })
    .sort((a, b) => a.report.systemId - b.report.systemId);
}

function onScreen({ k, x, y, area }: MapView, point: { x: number; y: number }): boolean {
  const px = point.x * k + x;
  const py = point.y * k + y;
  return (
    px >= area.left &&
    px <= area.left + area.width &&
    py >= area.top &&
    py <= area.top + area.height
  );
}
