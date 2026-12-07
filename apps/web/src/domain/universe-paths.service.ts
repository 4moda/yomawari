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
  /** One zero-length segment (`M x y h0`) per system; a round cap draws it as a dot. */
  dots: Record<MapBand, string>;
}

/**
 * The path data for the whole map: every gate between two of the systems, and every system as a
 * dot of its band. A gate with an end not in `systems` (J-space) is left out.
 */
export function universePaths(
  systems: readonly MapSystem[],
  gates: readonly { from: number; to: number }[],
): UniversePaths {
  const byId = new Map(systems.map((system) => [system.id, system]));
  const lines: string[] = [];
  for (const { from, to } of gates) {
    const a = byId.get(from);
    const b = byId.get(to);
    if (a !== undefined && b !== undefined) {
      lines.push(`M${String(a.x)} ${String(a.y)}L${String(b.x)} ${String(b.y)}`);
    }
  }
  const dots: Record<MapBand, string[]> = { high: [], low: [], null: [] };
  for (const { x, y, band } of systems) dots[band].push(`M${String(x)} ${String(y)}h0`);
  return {
    gates: lines.join(""),
    dots: { high: dots.high.join(""), low: dots.low.join(""), null: dots.null.join("") },
  };
}
