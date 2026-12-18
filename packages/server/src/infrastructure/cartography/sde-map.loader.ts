import {
  UNIVERSE_FORMAT_VERSION,
  type UniverseConstellation,
  type UniverseFile,
  type UniverseRegion,
  type UniverseStargate,
  type UniverseSystem,
} from "@yomawari/shared/universe";
import { z } from "zod";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  MapProjection,
  type Viewport,
} from "@yomawari/shared/domain/cartography/map-projection.service";
import {
  isWormholeSystemId,
  securityBandOf,
} from "@yomawari/shared/domain/cartography/security-band.value";
import { loadStarMap } from "./star-map.loader";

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

/** The fixed box of `universeMap` for the whole universe (written to the file as universeMapBox). */
export const UNIVERSE_MAP_VIEWPORT: Viewport = { width: 10_000, height: 10_000, padding: 0 };

export class SdeRowError extends Error {
  override readonly name = "SdeRowError";
}

// The fields of each table that the map uses. Other fields are dropped. z.int() is a safe
// integer, and z.number() accepts finite numbers only.
const sdeId = z.int().positive();
const gameName = z
  .string()
  .regex(/^\S(?:.*\S)?$/, "must not be empty or start or end with a space");
const point2D = z.object({ x: z.number(), y: z.number() });

const englishName = z.object({ en: gameName });

const sdeRow = z.object({ buildNumber: sdeId, releaseDate: z.string() });
const regionRow = z.object({ regionID: sdeId, name: englishName });
const constellationRow = z.object({ constellationID: sdeId, regionID: sdeId, name: englishName });
const solarSystemRow = z.object({
  solarSystemID: sdeId,
  regionID: sdeId,
  constellationID: sdeId,
  name: englishName,
  securityStatus: z.number(),
  position: point2D.extend({ z: z.number() }),
  position2D: point2D.optional(), // missing for J-space (checked in build 3772124)
});
const stargateRow = z.object({
  stargateID: sdeId,
  solarSystemID: sdeId,
  destination: z.object({ solarSystemID: sdeId }),
});

/**
 * Turns SDE rows into the universe file. A bad row throws an SdeRowError naming the table and the row
 * id; no row is skipped silently. The result is loaded once, so the domain rules are checked too.
 */
export function convertSde(tables: SdeTables): UniverseFile {
  const regions = new Map<number, UniverseRegion>();
  const regionRows = parseRows(
    "mapRegions",
    "regionID",
    regionRow,
    (r) => r.regionID,
    tables.regions,
  );
  for (const { id, label, row } of regionRows) {
    if (regions.has(id)) fail(label, "is given more than once");
    regions.set(id, { id, name: row.name.en });
  }
  const constellations = new Map<number, UniverseConstellation>();
  const constellationRows = parseRows(
    "mapConstellations",
    "constellationID",
    constellationRow,
    (r) => r.constellationID,
    tables.constellations,
  );
  for (const { id, label, row } of constellationRows) {
    if (constellations.has(id)) fail(label, "is given more than once");
    constellations.set(id, { id, name: row.name.en, regionId: row.regionID });
  }

  const systems = new Map<number, Omit<UniverseSystem, "universeMap">>();
  const systemRows = parseRows(
    "mapSolarSystems",
    "solarSystemID",
    solarSystemRow,
    (r) => r.solarSystemID,
    tables.solarSystems,
  );
  for (const { id, label, row } of systemRows) {
    if (id >= FIRST_SPECIAL_SYSTEM_ID) continue;
    if (systems.has(id)) fail(label, "is given more than once");
    const { regionID: regionId, constellationID: constellationId, position2D } = row;
    if (!regions.has(regionId)) fail(label, `has region ${String(regionId)}, not in mapRegions`);
    if (constellations.get(constellationId)?.regionId !== regionId) {
      fail(
        label,
        `has constellation ${String(constellationId)}, not in region ${String(regionId)}`,
      );
    }
    if (!position2D && !isWormholeSystemId(id)) fail(label, "has no position2D outside J-space");
    const system = {
      id: toSystemId(id),
      name: row.name.en,
      regionId,
      constellationId,
      securityStatus: row.securityStatus,
      position: row.position,
      position2D: position2D ?? null,
    };
    systems.set(id, { ...system, securityBand: securityBandOf(system) });
  }
  if (systems.size === 0) throw new SdeRowError("mapSolarSystems has no systems for the map");

  const gateRows = parseRows(
    "mapStargates",
    "stargateID",
    stargateRow,
    (r) => r.stargateID,
    tables.stargates,
  );
  const gateIds = new Set<number>();
  const directions = new Set(
    gateRows.map(
      ({ row }) => `${String(row.solarSystemID)}>${String(row.destination.solarSystemID)}`,
    ),
  );
  // The SDE lists each gate from both sides; the pair is kept once.
  const stargates = new Map<string, UniverseStargate>();
  for (const { id, label, row } of gateRows) {
    if (gateIds.has(id)) fail(label, "is given more than once");
    gateIds.add(id);
    const from = row.solarSystemID;
    const to = row.destination.solarSystemID;
    for (const end of [from, to]) {
      if (!systems.has(end)) fail(label, `joins system ${String(end)}, which is not on the map`);
    }
    if (from === to) fail(label, `leads from system ${String(from)} to itself`);
    if (!directions.has(`${String(to)}>${String(from)}`)) {
      fail(label, `has no gate back from system ${String(to)} to ${String(from)}`);
    }
    const pair = from < to ? { from, to } : { from: to, to: from };
    stargates.set(`${String(pair.from)}-${String(pair.to)}`, pair);
  }
  if (stargates.size === 0) throw new SdeRowError("mapStargates has no stargates for the map");

  const sde = sdeRow.safeParse(tables.sde);
  if (!sde.success) fail("_sde", issues(sde.error));
  const sorted = [...systems.values()].sort(byId);
  const points = universeMapPoints(sorted);
  // Only the regions and constellations that hold a system on the map.
  const usedRegions = new Set(sorted.map((s) => s.regionId));
  const usedConstellations = new Set(sorted.map((s) => s.constellationId));
  const file: UniverseFile = {
    formatVersion: UNIVERSE_FORMAT_VERSION,
    sde: sde.data,
    universeMapBox: { width: UNIVERSE_MAP_VIEWPORT.width, height: UNIVERSE_MAP_VIEWPORT.height },
    regions: [...regions.values()].filter((r) => usedRegions.has(r.id)).sort(byId),
    constellations: [...constellations.values()]
      .filter((c) => usedConstellations.has(c.id))
      .sort(byId),
    systems: sorted.map((s) => ({ ...s, universeMap: points.get(s.id) ?? null })),
    stargates: [...stargates.values()].sort((a, b) => a.from - b.from || a.to - b.to),
  };
  loadStarMap(file);
  return file;
}

function byId(a: { id: number }, b: { id: number }): number {
  return a.id - b.id;
}

/** Each system's place in UNIVERSE_MAP_VIEWPORT, rounded to 0.1. J-space gets none. */
function universeMapPoints(
  systems: readonly Omit<UniverseSystem, "universeMap">[],
): Map<number, { x: number; y: number }> {
  const projected = new MapProjection(UNIVERSE_MAP_VIEWPORT).project(
    systems.map((s) => ({ ...s, id: toSystemId(s.id) })),
  );
  const round = (value: number) => Math.round(value * 10) / 10;
  return new Map(projected.points.map((p) => [p.systemId, { x: round(p.x), y: round(p.y) }]));
}

/**
 * Parses each row with its table's schema. Errors name the row by its id, or by its line when
 * the id itself is bad.
 */
function parseRows<T>(
  table: string,
  idKey: string,
  schema: z.ZodType<T>,
  idOf: (row: T) => number,
  rows: readonly unknown[],
): { id: number; label: string; row: T }[] {
  const idOnly = z.object({ [idKey]: sdeId });
  return rows.map((data, i) => {
    const row = schema.safeParse(data);
    if (row.success) {
      const id = idOf(row.data);
      return { id, label: `${table} ${idKey} ${String(id)}`, row: row.data };
    }
    const key = idOnly.safeParse(data);
    const label = key.success
      ? `${table} ${idKey} ${String(key.data[idKey])}`
      : `${table} line ${String(i + 1)}`;
    return fail(label, issues(row.error));
  });
}

function fail(label: string, problem: string): never {
  throw new SdeRowError(`${label} ${problem}`);
}

/** Zod's issues as "is invalid: path: message; ...". */
function issues(error: z.ZodError): string {
  const list = error.issues.map((issue) =>
    issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
  );
  return `is invalid: ${list.join("; ")}`;
}
