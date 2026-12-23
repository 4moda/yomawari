import { z } from "zod";

/** The SDE category of ships (`groups.categoryID`). */
const SHIP_CATEGORY_ID = 6;

/** A ship's names in the client languages that intel is written in. */
export interface ShipNames {
  readonly id: number;
  readonly groupId: number;
  /** `ja` and `zh` are left out where the SDE has none. */
  readonly names: { readonly en: string; readonly ja?: string; readonly zh?: string };
}

/** The ship dictionary file, data/ships.json, made by `sde:import`; web reads the names, the feed the groups. */
export interface ShipNameFile {
  readonly formatVersion: 1;
  readonly sde: { readonly buildNumber: number; readonly releaseDate: string };
  /** Published ships, sorted by type id. */
  readonly ships: readonly ShipNames[];
}

/** The parsed JSONL rows of the SDE tables the dictionary is made from (ADR 0004). */
export interface ShipTables {
  readonly sde: unknown;
  readonly groups: readonly unknown[];
  readonly types: readonly unknown[];
}

export class ShipRowError extends Error {
  override readonly name = "ShipRowError";
}

const sdeId = z.int().nonnegative(); // groups and types both have a row 0
const sdeRow = z.object({ buildNumber: z.int().positive(), releaseDate: z.string() });
const groupRow = z.object({ groupID: sdeId, categoryID: sdeId });
// Every type has these; the names are checked for ships only.
const typeRow = z.object({ typeID: sdeId, groupID: sdeId, published: z.boolean() });
const shipRow = z.object({
  name: z.object({
    en: z.string().trim().min(1),
    ja: z.string().trim().optional(),
    zh: z.string().trim().optional(),
  }),
});

/** Turns SDE rows into the ship dictionary. A bad row throws a ShipRowError. */
export function convertShipNames(tables: ShipTables): ShipNameFile {
  const shipGroups = new Set<number>();
  tables.groups.forEach((data, i) => {
    const group = parse(groupRow, data, `groups line ${String(i + 1)}`);
    if (group.categoryID === SHIP_CATEGORY_ID) shipGroups.add(group.groupID);
  });

  const ships: ShipNames[] = [];
  tables.types.forEach((data, i) => {
    const type = parse(typeRow, data, `types line ${String(i + 1)}`);
    if (!type.published || !shipGroups.has(type.groupID)) return;
    const { name } = parse(shipRow, data, `types typeID ${String(type.typeID)}`);
    ships.push({
      id: type.typeID,
      groupId: type.groupID,
      // An empty name is left out like a missing one.
      names: { en: name.en, ...(name.ja && { ja: name.ja }), ...(name.zh && { zh: name.zh }) },
    });
  });
  if (ships.length === 0) throw new ShipRowError("types has no published ships");

  return {
    formatVersion: 1,
    sde: parse(sdeRow, tables.sde, "_sde"),
    ships: ships.sort((a, b) => a.id - b.id),
  };
}

function parse<T>(schema: z.ZodType<T>, data: unknown, label: string): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new ShipRowError(`${label} is invalid: ${z.prettifyError(result.error)}`);
}
