import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { UNIVERSE_FORMAT_VERSION, type UniverseFile } from "@yomawari/shared/universe";
import { z } from "zod";
import {
  createSdeVersion,
  InvalidSdeVersionError,
  type SdeVersion,
} from "@yomawari/shared/domain/cartography/sde-version.value";
import { loadStarMap, type StarMap } from "./star-map.loader";

// The shape of the universe file. The web has the same schema in universe-file.client.ts; keep the
// two in step (zod stays in infrastructure, so there is no common place for it).
// The type annotation is a one-way check: the build fails when the schema lacks a required field
// of the shared type or gives a field another type. It does not catch an extra field in the
// schema, or an optional field of the type that the schema lacks.
// Values are checked by the domain rules in loadStarMap.
const point2D = z.object({ x: z.number(), y: z.number() });
const sdeSchema = z.object({ buildNumber: z.number(), releaseDate: z.string() });
const universeFileSchema: z.ZodType<UniverseFile> = z.object({
  formatVersion: z.literal(UNIVERSE_FORMAT_VERSION),
  sde: sdeSchema,
  universeMapBox: z.object({ width: z.number(), height: z.number() }),
  regions: z.array(z.object({ id: z.number(), name: z.string() })),
  constellations: z.array(z.object({ id: z.number(), name: z.string(), regionId: z.number() })),
  systems: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      regionId: z.number(),
      constellationId: z.number(),
      securityStatus: z.number(),
      securityBand: z.enum(["high", "low", "null", "wormhole"]),
      position: point2D.extend({ z: z.number() }),
      position2D: point2D.nullable(),
      universeMap: point2D.nullable(),
    }),
  ),
  stargates: z.array(z.object({ from: z.number(), to: z.number() })),
});

/** Throws a ZodError for a file of another shape or format version. */
export function parseUniverseFile(json: unknown): UniverseFile {
  return universeFileSchema.parse(json);
}

/** The universe file on disk (data/universe.json, committed), shared with the web (ADR 0007). */
export class UniverseFileRepository {
  constructor(private readonly path: string) {}

  /** Writes the file as indented JSON, so a new SDE build gives a readable diff. */
  async save(file: UniverseFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    // Not atomic: a failed write leaves a broken file, which git shows and sde:import replaces.
    await writeFile(this.path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  }

  /** Throws a ZodError for a file of another shape or format version. */
  async load(): Promise<StarMap> {
    return loadStarMap(parseUniverseFile(await this.read()));
  }

  /**
   * The previous version for the importer’s log. A missing file or bad contents do not prevent
   * rebuilding it. Read errors such as missing permissions still stop the import.
   */
  async versionForImport(): Promise<SdeVersion | null> {
    try {
      return createSdeVersion(z.object({ sde: sdeSchema }).parse(await this.read()).sde);
    } catch (error) {
      if (
        (error instanceof Error && "code" in error && error.code === "ENOENT") ||
        error instanceof SyntaxError ||
        error instanceof z.ZodError ||
        error instanceof InvalidSdeVersionError
      )
        return null;
      throw error;
    }
  }

  private async read(): Promise<unknown> {
    return JSON.parse(await readFile(this.path, "utf8"));
  }
}
