import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { SdeVersion } from "../domain/sde-version.value";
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
    await writeFile(this.path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  }

  async load(): Promise<StarMap> {
    return loadStarMap(JSON.parse(await readFile(this.path, "utf8")) as StarMapFile);
  }

  /** The SDE version of the saved map, or null when there is no file yet. */
  async version(): Promise<SdeVersion | null> {
    try {
      return (await this.load()).sdeVersion;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  }
}
