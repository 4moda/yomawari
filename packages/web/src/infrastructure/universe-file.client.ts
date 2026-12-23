import { UNIVERSE_FORMAT_VERSION, type UniverseFile } from "@yomawari/shared/universe";
import { z } from "zod";
import type { UniverseSource } from "../application/universe-source.port";
import { keepAnswer } from "./kept-answer.client";

/** Where the web host serves data/universe.json (vite.config.ts). */
export const UNIVERSE_FILE_URL = "/data/universe.json";

// The same schema as the server's in universe-file.repository.ts; keep the two in step. zod stays
// in infrastructure and packages/shared takes no npm packages, so there is no common place for it.
// The type annotation fails the build when the schema lacks a required field of the shared type
// or gives a field another type (not when the schema has an extra field).
const point2D = z.object({ x: z.number(), y: z.number() });
const universeFileSchema: z.ZodType<UniverseFile> = z.object({
  formatVersion: z.literal(UNIVERSE_FORMAT_VERSION),
  sde: z.object({ buildNumber: z.number(), releaseDate: z.string() }),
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

/** The universe file over HTTP, a static file on the same origin (not an API). */
export class UniverseFileClient implements UniverseSource {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  /** Read and checked once per page, for the map and intel together. A failure is not kept. */
  readonly load = keepAnswer(() => this.read(), Infinity);

  private async read(): Promise<UniverseFile> {
    const response = await this.fetchFn(UNIVERSE_FILE_URL);
    if (!response.ok) {
      throw new Error(`Cannot fetch ${UNIVERSE_FILE_URL}: HTTP ${String(response.status)}`);
    }
    return universeFileSchema.parse(await response.json());
  }
}
