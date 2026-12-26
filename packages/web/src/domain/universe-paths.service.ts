/** The security bands drawn on the universe map; J-space has no place on it. */
export type MapBand = "high" | "low" | "null";

/** A system on the universe map: its place in the map's box and its band. */
export interface MapSystem {
  id: number;
  x: number;
  y: number;
  band: MapBand;
}

/** The SVG path data of the base layers (ADR 0008). */
export interface UniversePaths {
  /** One `M x y L x y` segment per gate. */
  gates: string;
  /** One quadratic curve per Ansiblex jump bridge. */
  jumpBridges: string;
  /** One zero-length segment (`M x y h0`) per system; a round cap draws it as a dot. */
  dots: Record<MapBand, string>;
}

/** A line between two systems, by id. */
interface Link {
  from: number;
  to: number;
}

// Estimated from the in-game 2D map, in universe map units.
const BRIDGE_RADIUS = 620;

type Point = Pick<MapSystem, "x" | "y">;

/** The curve of an Ansiblex, and the point halfway along it. */
export function bridgeShape(a: Point, b: Point): { readonly d: string; readonly middle: Point } {
  // Bow upward (right for vertical links), independent of the order of the two ends.
  const leftToRight = a.x < b.x || (a.x === b.x && a.y < b.y);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // Midpoint height is length² / (8 * radius). The control point moves twice
  // that far, capped at 30% of the length to keep the bow within 15%.
  const offset = Math.min(Math.hypot(dx, dy) / (4 * BRIDGE_RADIUS), 0.3);
  const bend = leftToRight ? -offset : offset;
  const cx = (a.x + b.x) / 2 - dy * bend;
  const cy = (a.y + b.y) / 2 + dx * bend;
  return {
    d: `M${String(a.x)} ${String(a.y)}Q${String(cx)} ${String(cy)} ${String(b.x)} ${String(b.y)}`,
    middle: { x: (a.x + 2 * cx + b.x) / 4, y: (a.y + 2 * cy + b.y) / 4 },
  };
}

function segments(
  byId: ReadonlyMap<number, MapSystem>,
  links: readonly Link[],
  kind: "gate" | "bridge",
): string {
  const lines: string[] = [];
  for (const { from, to } of links) {
    const a = byId.get(from);
    const b = byId.get(to);
    if (a !== undefined && b !== undefined) {
      lines.push(
        kind === "bridge"
          ? bridgeShape(a, b).d
          : `M${String(a.x)} ${String(a.y)}L${String(b.x)} ${String(b.y)}`,
      );
    }
  }
  return lines.join("");
}

/**
 * The path data for the whole map: every gate and every Ansiblex jump bridge between two of the
 * systems, and every system as a dot of its band. A link with an end not in `systems` (J-space)
 * is left out.
 */
export function universePaths(
  systems: readonly MapSystem[],
  gates: readonly Link[],
  jumpBridges: readonly Link[] = [],
): UniversePaths {
  const byId = new Map(systems.map((system) => [system.id, system]));
  const dots: Record<MapBand, string[]> = { high: [], low: [], null: [] };
  for (const { x, y, band } of systems) dots[band].push(`M${String(x)} ${String(y)}h0`);
  return {
    gates: segments(byId, gates, "gate"),
    jumpBridges: segments(byId, jumpBridges, "bridge"),
    dots: { high: dots.high.join(""), low: dots.low.join(""), null: dots.null.join("") },
  };
}

/**
 * Group the generated Mx yh0 dot subpaths into spatial tiles.
 * Keeping each complete dot in one tile preserves the geometry and lets the
 * SVG painter cull paths whose bounds are off-screen. Not a parser for external SVG.
 */
export function tileUniverseDots(
  path: string,
  { width, height }: { readonly width: number; readonly height: number },
): readonly { readonly tile: string; readonly d: string }[] {
  const columns = 8;
  const tiles = new Map<string, string[]>();
  for (const part of path.split("M")) {
    if (!part) continue;
    const [rawX, rawY] = part.split(/[ h]/);
    const x = Number(rawX);
    const y = Number(rawY);
    const column = Math.floor((x / width) * columns);
    const row = Math.floor((y / height) * columns);
    const tile = String(column) + ":" + String(row);
    const list = tiles.get(tile);
    if (list === undefined) tiles.set(tile, ["M" + part]);
    else list.push("M" + part);
  }
  return [...tiles].map(([tile, commands]) => ({ tile, d: commands.join("") }));
}
