import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ShipNameFile } from "./ship-name.loader";

/** The ship dictionary on disk (data/ships.json, committed). */
export class ShipNameFileRepository {
  constructor(private readonly path: string) {}

  /** Writes the file as indented JSON, so a new SDE build gives a readable diff. */
  async save(file: ShipNameFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    // Not atomic: a failed write leaves a broken file, which git shows and sde:import replaces.
    await writeFile(this.path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  }
}
