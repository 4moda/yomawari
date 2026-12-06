import { isWormholeSystemId } from "../domain/security-band.value";
import { loadStarMap, type StarMapFile, type StarMapSystem } from "./star-map.loader";

/** The parsed JSONL rows of the SDE tables the map is made from (ADR 0004). */
export interface SdeTables {
  /** The one row of `_sde`, with `buildNumber` and `releaseDate`. */
  readonly sde: unknown;
  readonly solarSystems: readonly unknown[];
  readonly stargates: readonly unknown[];
  readonly regions: readonly unknown[];
  readonly constellations: readonly unknown[];
}

/**
 * Systems from this id up are left off the map. In build 3772124 they are the 401 systems of the
 * regions ADR01-05, VR-01-05 and GPMR-01, none with a stargate. A gate to one fails the import.
 */
const FIRST_SPECIAL_SYSTEM_ID = 32_000_000;

export class SdeRowError extends Error {
  override readonly name = "SdeRowError";
}

/**
 * Turns SDE rows into the map file. A bad row throws an SdeRowError naming the table and the row
 * id; no row is skipped silently. The result is loaded once, so the domain rules are checked too.
 */
export function convertSde(tables: SdeTables): StarMapFile {
  const regionIds = new Set(keyed("mapRegions", tables.regions, "regionID").map((r) => r.id));
  const regionOfConstellation = new Map(
    keyed("mapConstellations", tables.constellations, "constellationID").map((r) => [
      r.id,
      r.row.int("regionID"),
    ]),
  );

  const systems = new Map<number, StarMapSystem>();
  for (const { id, row } of keyed("mapSolarSystems", tables.solarSystems, "solarSystemID")) {
    if (id >= FIRST_SPECIAL_SYSTEM_ID) continue;
    if (systems.has(id)) row.fail("is given more than once");
    const regionId = row.int("regionID");
    if (!regionIds.has(regionId)) row.fail(`has region ${String(regionId)}, not in mapRegions`);
    const constellationId = row.int("constellationID");
    if (regionOfConstellation.get(constellationId) !== regionId) {
      row.fail(`has constellation ${String(constellationId)}, not in region ${String(regionId)}`);
    }
    // The SDE gives J-space systems no position2D (checked in build 3772124).
    const has2D = row.has("position2D");
    if (!has2D && !isWormholeSystemId(id)) row.fail("has no position2D outside J-space");
    systems.set(id, {
      id,
      name: row.text("name.en"),
      securityStatus: row.finite("securityStatus"),
      regionId,
      constellationId,
      position: {
        x: row.finite("position.x"),
        y: row.finite("position.y"),
        z: row.finite("position.z"),
      },
      position2D: has2D ? { x: row.finite("position2D.x"), y: row.finite("position2D.y") } : null,
    });
  }

  // The SDE lists each gate from both sides; the pair is kept once.
  const stargates = new Map<string, readonly [number, number]>();
  for (const { row } of keyed("mapStargates", tables.stargates, "stargateID")) {
    const from = row.int("solarSystemID");
    const to = row.int("destination.solarSystemID");
    for (const end of [from, to]) {
      if (!systems.has(end)) row.fail(`joins system ${String(end)}, which is not on the map`);
    }
    if (from === to) row.fail(`leads from system ${String(from)} to itself`);
    const pair = from < to ? ([from, to] as const) : ([to, from] as const);
    stargates.set(pair.join("-"), pair);
  }

  const sde = new SdeRow("_sde", tables.sde);
  const file: StarMapFile = {
    sde: { buildNumber: sde.int("buildNumber"), releaseDate: sde.text("releaseDate") },
    systems: [...systems.values()].sort((a, b) => a.id - b.id),
    stargates: [...stargates.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
  };
  loadStarMap(file);
  return file;
}

/** Reads each row's id; from then on the row's errors name the id instead of the line. */
function keyed(table: string, rows: readonly unknown[], idKey: string) {
  return rows.map((data, i) => {
    const row = new SdeRow(`${table} line ${String(i + 1)}`, data);
    const id = row.int(idKey);
    return { id, row: new SdeRow(`${table} ${idKey} ${String(id)}`, data) };
  });
}

/** Reads the fields of one SDE row. Every error starts with the row's label. */
class SdeRow {
  constructor(
    private readonly label: string,
    private readonly data: unknown,
  ) {
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      this.fail("is not an object");
    }
  }

  fail(problem: string): never {
    throw new SdeRowError(`${this.label} ${problem}`);
  }

  has(path: string): boolean {
    return this.value(path) !== undefined;
  }

  /** A positive safe integer: an id or a build number. */
  int(path: string): number {
    const value = this.value(path);
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
    return this.fail(`has ${path} ${show(value)}, not a positive integer`);
  }

  finite(path: string): number {
    const value = this.value(path);
    if (typeof value === "number" && Number.isFinite(value)) return value;
    return this.fail(`has ${path} ${show(value)}, not a finite number`);
  }

  text(path: string): string {
    const value = this.value(path);
    if (typeof value === "string" && value.trim() !== "") return value;
    return this.fail(`has ${path} ${show(value)}, not a text`);
  }

  /** The value at a dotted path such as "destination.solarSystemID", or undefined. */
  private value(path: string): unknown {
    let value: unknown = this.data;
    for (const key of path.split(".")) {
      value =
        typeof value === "object" && value !== null
          ? (value as Record<string, unknown>)[key]
          : undefined;
    }
    return value;
  }
}

/** A value for an error message. String() keeps Infinity, which JSON.stringify turns into null. */
function show(value: unknown): string {
  if (value === undefined) return "missing";
  return typeof value === "number" ? String(value) : JSON.stringify(value);
}
