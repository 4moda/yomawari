import {
  boxesOverlap,
  type LabelBox,
  type LabelCandidate,
  placeLabels,
} from "./label-placement.service";

/** Below this zoom the universe map names regions; from it, systems (ADR 0008). */
export const SYSTEM_NAMES_FROM = 4;

/**
 * Name sizes in screen pixels, as in the SCSS of the universe map. A region name is centred on
 * its point; a system name hangs below its dot, with its baseline `SYSTEM_BASELINE` below it.
 */
const REGION_FONT = 13;
const SYSTEM_FONT = 11;
export const SYSTEM_BASELINE = 14;
/** Half the widest dot (4 px from about 3x, as in the SCSS). A dot blocks the other names. */
const DOT_RADIUS = 2;
/** Rough character widths in em; region names are bold. An estimate is enough. */
const CHAR_WIDTH = { region: 0.65, system: 0.6 };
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
 * The part of the box on the screen and the box units per screen pixel, for a box drawn in an svg
 * of `screen` pixels. The svg fits the box inside itself and centres it ("meet"), so a screen of
 * another shape shows more of the map beside the box (or above and below it). An svg with no size
 * (before layout, and in jsdom) counts as the whole box, one unit a pixel.
 */
export function screenArea(
  box: { width: number; height: number },
  screen: { width: number; height: number },
): { unit: number; area: LabelBox } {
  if (screen.width === 0 || screen.height === 0) {
    return { unit: 1, area: { left: 0, top: 0, width: box.width, height: box.height } };
  }
  const unit = Math.max(box.width / screen.width, box.height / screen.height);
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
 * systems) first; they may lie over dots. From it, the names of systems in view, by name then id,
 * none over another name or any dot in view. Either way no two names overlap (`placeLabels`), and
 * only names wholly on the screen show, so none is cut at the edge.
 */
export function universeNames(
  view: MapView,
  regions: readonly RegionPoint[],
  systems: readonly NamedPoint[],
): UniverseNames {
  // The wheel multiplies the zoom step by step, so "4x" may come out as 3.9999...; a small
  // tolerance counts that as 4x.
  if (view.k < SYSTEM_NAMES_FROM - 1e-3) {
    const candidates = regions.flatMap((region): LabelCandidate[] => {
      const box = nameBox(view, region, "region");
      return within(box, view.area) ? [{ ...region, rank: -region.systems, box }] : [];
    });
    return { kind: "region", names: chosen(regions, placeLabels(candidates)) };
  }
  const whole = new Set<number>();
  const candidates = systems.flatMap((system): LabelCandidate[] => {
    const [x, y] = onScreen(view, system);
    const side = 2 * (DOT_RADIUS + GAP) * view.unit;
    const marker = { left: x - side / 2, top: y - side / 2, width: side, height: side };
    if (!boxesOverlap(marker, view.area)) return [];
    const box = nameBox(view, system, "system");
    if (within(box, view.area)) whole.add(system.id);
    // A name cut by the edge takes its turn last and is then dropped; its dot still blocks names.
    return [{ ...system, rank: whole.has(system.id) ? 0 : 1, box, marker }];
  });
  const shown = [...placeLabels(candidates)].filter((id) => whole.has(id));
  return { kind: "system", names: chosen(systems, new Set(shown)) };
}

/** Where a point of the box is drawn under the zoom (in box units). */
function onScreen(view: MapView, { x, y }: NamedPoint): [number, number] {
  return [x * view.k + view.x, y * view.k + view.y];
}

/**
 * The estimated box of a name around its point on the screen (in box units). The text runs from
 * about 0.8 em above the baseline (capitals) to 0.2 em below it (descenders).
 */
function nameBox(view: MapView, point: NamedPoint, kind: "region" | "system"): LabelBox {
  const [x, y] = onScreen(view, point);
  const font = kind === "region" ? REGION_FONT : SYSTEM_FONT;
  // A region name's baseline is 0.3 em below its point, which centres the text on it.
  const baseline = kind === "region" ? 0.3 * font : SYSTEM_BASELINE;
  const width = point.name.length * font * CHAR_WIDTH[kind] + 2 * GAP;
  const top = baseline - 0.8 * font - GAP;
  return pixelsAround(view.unit, x, y, { left: -width / 2, top, width, height: font + 2 * GAP });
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

/** The points whose ids were chosen, as plain named points, in their original order. */
function chosen(points: readonly NamedPoint[], ids: Set<number>): NamedPoint[] {
  return points.flatMap(({ id, name, x, y }) => (ids.has(id) ? [{ id, name, x, y }] : []));
}
