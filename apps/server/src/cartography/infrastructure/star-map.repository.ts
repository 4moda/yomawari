import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createSdeVersion, type SdeVersion } from "../domain/sde-version.value";
import { loadStarMap, type StarMap, type StarMapFile } from "./star-map.loader";

/**
 * The map file on disk (apps/server/data/star-map.json, committed). It is our own output of
 * convertSde, so it is read without a schema; loadStarMap still checks it with the domain rules.
 */
export class StarMapRepository {
  constructor(private readonly path: string) {}

  /** Writes the file as indented JSON, so a new SDE build gives a readable diff. */
  async save(file: StarMapFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    // Not atomic: a failed write leaves a broken file, which git shows and sde:import replaces.
    await writeFile(this.path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  }

  async load(): Promise<StarMap> {
    return loadStarMap(await this.read());
  }

  /**
   * The SDE version of the saved map, or null when there is no file yet. Only `sde` is checked,
   * so a file that the domain rules no longer accept cannot block a new import.
   */
  async version(): Promise<SdeVersion | null> {
    try {
      return createSdeVersion((await this.read()).sde);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  }

  private async read(): Promise<StarMapFile> {
    return JSON.parse(await readFile(this.path, "utf8")) as StarMapFile;
  }
}
