import { type LabelBox, type LabelCandidate, placeLabels } from "./label-placement.service";

/** The universe map zooms from 1x to 54x (ADR 0008): three presses of a zoom button (1.5x) past 16x. */
export const MAX_ZOOM = 54;

/**
 * From this zoom the map names every system in view instead of the regions (ADR 0008): one press
 * of a zoom button (1.5x) below 16x, about 10.7x.
 */
export const SYSTEM_NAMES_FROM = 16 / 1.5;

/**
 * Margin around the visible screen (in screen widths/heights on each side) where system names are
 * drawn in advance (ADR 0008), so systems entering during a drag already have their names.
 */
export const SYSTEM_NAMES_MARGIN = 1;

/**
 * Sizes in screen pixels, as in the SCSS of the universe map. A region name is centred on its
 * point; a system name hangs below its dot, with its baseline `SYSTEM_BASELINE` below it.
 */
const REGION_FONT = 13;
export const SYSTEM_BASELINE = 14;
/** A rough character width in em for the bold region names. An estimate is enough. */
const CHAR_WIDTH = 0.65;
/** Space kept around each box: half the width of the name's halo. */
const GAP = 1.5;

/** A named point in the map's box (`universeMap`). */
export interface NamedPoint {
  id: number;
  name: string;
  x: number;
  y: number;
}

/** A region's name point and how many systems it has on the map. */
export interface RegionPoint extends NamedPoint {
  systems: number;
}

/**
 * The zoom as d3-zoom gives it (a point p in the box is drawn at p * k + (x, y)), the part of the
 * box on the screen (`area`) and how many box units make one screen pixel (`unit`).
 */
export interface MapView {
  k: number;
  x: number;
  y: number;
  area: LabelBox;
  unit: number;
}

/**
 * The box units per screen pixel at which the whole box just fits in a screen of `screen` pixels.
 * 1 for a screen with no size (before layout, and in jsdom).
 */
export function fitUnit(
  box: { width: number; height: number },
  screen: { width: number; height: number },
): number {
  if (screen.width === 0 || screen.height === 0) return 1;
  return Math.max(box.width / screen.width, box.height / screen.height);
}

/**
 * The part of the box a screen of `screen` pixels shows around the box's middle, at `unit` box
 * units per screen pixel (by default, the whole box fitted in). A screen of another shape or size
 * than the unit was chosen for shows more of the map beside the box, or crops it. A screen with no
 * size counts as the whole box, one unit a pixel.
 */
export function screenArea(
  box: { width: number; height: number },
  screen: { width: number; height: number },
  unit = fitUnit(box, screen),
): { unit: number; area: LabelBox } {
  if (screen.width === 0 || screen.height === 0) {
    return { unit: 1, area: { left: 0, top: 0, width: box.width, height: box.height } };
  }
  const area = {
    left: (box.width - screen.width * unit) / 2,
    top: (box.height - screen.height * unit) / 2,
    width: screen.width * unit,
    height: screen.height * unit,
  };
  return { unit, area };
}

/** Whether two views are the same, so the names need not be placed again. */
export function sameView(a: MapView, b: MapView): boolean {
  return (
    a.k === b.k &&
    a.x === b.x &&
    a.y === b.y &&
    a.unit === b.unit &&
    a.area.left === b.area.left &&
    a.area.top === b.area.top &&
    a.area.width === b.area.width &&
    a.area.height === b.area.height
  );
}

/** Whether `view` has panned (at the same zoom, showing system names) past `placed`'s margin. */
export function outsideSystemNamesMargin(placed: MapView, view: MapView): boolean {
  if (!showsSystemNames(placed.k) || view.k !== placed.k) return false;
  const visible: LabelBox = {
    left: view.area.left + placed.x - view.x,
    top: view.area.top + placed.y - view.y,
    width: view.area.width,
    height: view.area.height,
  };
  return !within(visible, bufferedArea(placed.area));
}

/** The names to draw: region names or system names, at their points in the map's box. */
export interface UniverseNames {
  kind: "region" | "system";
  names: NamedPoint[];
}

/**
 * One point per region that has systems on the map, at the mean of its systems' points. Regions
 * with no system in `systems` are left out.
 */
export function regionPoints(
  regions: readonly { id: number; name: string }[],
  systems: readonly { regionId: number; x: number; y: number }[],
): RegionPoint[] {
  const sums = new Map<number, { x: number; y: number; count: number }>();
  for (const { regionId, x, y } of systems) {
    const sum = sums.get(regionId) ?? { x: 0, y: 0, count: 0 };
    sums.set(regionId, { x: sum.x + x, y: sum.y + y, count: sum.count + 1 });
  }
  return regions.flatMap(({ id, name }) => {
    const sum = sums.get(id);
    if (sum === undefined) return [];
    return [{ id, name, x: sum.x / sum.count, y: sum.y / sum.count, systems: sum.count }];
  });
}

/**
 * The names to show for a view. Below `SYSTEM_NAMES_FROM`, region names, larger regions (more
 * systems) first, decluttered by `placeLabels`: no two overlap, none is cut by the edge of the
 * screen, and they may lie over dots. From `SYSTEM_NAMES_FROM`, the name of every system in view
 * and within `SYSTEM_NAMES_MARGIN` screens around it, overlapping or not.
 */
export function universeNames(
  view: MapView,
  regions: readonly RegionPoint[],
  systems: readonly NamedPoint[],
): UniverseNames {
  if (showsSystemNames(view.k)) {
    const area = bufferedArea(view.area);
    const inView = systems.filter((system) => {
      const [x, y] = onScreen(view, system);
      return (
        x >= area.left &&
        x <= area.left + area.width &&
        y >= area.top &&
        y <= area.top + area.height
      );
    });
    return { kind: "system", names: inView.map(({ id, name, x, y }) => ({ id, name, x, y })) };
  }
  const candidates = regions.flatMap((region): LabelCandidate[] => {
    const box = nameBox(view, region);
    return within(box, view.area) ? [{ ...region, rank: -region.systems, box }] : [];
  });
  const shown = placeLabels(candidates);
  return {
    kind: "region",
    names: regions.flatMap(({ id, name, x, y }) => (shown.has(id) ? [{ id, name, x, y }] : [])),
  };
}

/**
 * Whether `k` is at or above the system-names zoom threshold. The zoom is multiplied step by step,
 * so the threshold may come out a hair under it; a small tolerance counts that as reached.
 */
function showsSystemNames(k: number): boolean {
  return k >= SYSTEM_NAMES_FROM - 1e-3;
}

/** The screen area extended by `SYSTEM_NAMES_MARGIN` screens on each side. */
function bufferedArea(area: LabelBox): LabelBox {
  const dx = area.width * SYSTEM_NAMES_MARGIN;
  const dy = area.height * SYSTEM_NAMES_MARGIN;
  return {
    left: area.left - dx,
    top: area.top - dy,
    width: area.width + 2 * dx,
    height: area.height + 2 * dy,
  };
}

/** Where a point of the box is drawn under the zoom (in box units). */
function onScreen(view: MapView, { x, y }: NamedPoint): [number, number] {
  return [x * view.k + view.x, y * view.k + view.y];
}

/**
 * The estimated box of a region name around its point on the screen (in box units). The text
 * runs from about 0.8 em above the baseline (capitals) to 0.2 em below it (descenders), and its
 * baseline is 0.3 em below the point, which centres it there.
 */
function nameBox(view: MapView, point: NamedPoint): LabelBox {
  const [x, y] = onScreen(view, point);
  const width = point.name.length * REGION_FONT * CHAR_WIDTH + 2 * GAP;
  const top = 0.3 * REGION_FONT - 0.8 * REGION_FONT - GAP;
  const height = REGION_FONT + 2 * GAP;
  return pixelsAround(view.unit, x, y, { left: -width / 2, top, width, height });
}

/** A box given in screen pixels around (x, y), in box units. */
function pixelsAround(unit: number, x: number, y: number, box: LabelBox): LabelBox {
  return {
    left: x + box.left * unit,
    top: y + box.top * unit,
    width: box.width * unit,
    height: box.height * unit,
  };
}

/** Whether the box lies wholly inside the area. */
function within(box: LabelBox, area: LabelBox): boolean {
  return (
    box.left >= area.left &&
    box.top >= area.top &&
    box.left + box.width <= area.left + area.width &&
    box.top + box.height <= area.top + area.height
  );
}
