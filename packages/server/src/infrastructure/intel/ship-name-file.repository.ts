import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import type { ShipNameFile } from "./ship-name.loader";

const shipNameFileSchema = z.object({
  formatVersion: z.literal(1),
  sde: z.object({ buildNumber: z.number(), releaseDate: z.string() }),
  ships: z.array(
    z.object({
      id: z.number(),
      groupId: z.number().int().positive(),
      names: z.object({ en: z.string(), ja: z.string().optional(), zh: z.string().optional() }),
    }),
  ),
});

/** Throws a ZodError for a file of another shape or format version. */
export function parseShipNameFile(json: unknown): ShipNameFile {
  // zod types an optional field as `string | undefined`; JSON has no undefined.
  return shipNameFileSchema.parse(json) as ShipNameFile;
}

/** The ship dictionary on disk (data/ships.json, committed). */
export class ShipNameFileRepository {
  constructor(private readonly path: string) {}

  /** Writes the file as indented JSON, so a new SDE build gives a readable diff. */
  async save(file: ShipNameFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    // Not atomic: a failed write leaves a broken file, which git shows and sde:import replaces.
    await writeFile(this.path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  }

  /** Throws a ZodError for a file of another shape or format version. */
  async load(): Promise<ShipNameFile> {
    return parseShipNameFile(JSON.parse(await readFile(this.path, "utf8")));
  }
}
