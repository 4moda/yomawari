import { z } from "zod";
import type { SdeTables } from "./sde-map.loader";

/** The index of the newest SDE release. It redirects to the dated release (ADR 0004). */
export const SDE_LATEST_URL = "https://sde.evetech.net/tranquility/latest/";

/** The map tables, and the two more that the ship dictionary (intel) is made from. */
export interface SdeDownload extends SdeTables {
  readonly groups: readonly unknown[];
  readonly types: readonly unknown[];
}

export class SdeDownloadError extends Error {
  override readonly name = "SdeDownloadError";
}

// The parts of the index the import uses. A table without JSONL fails only if the map needs it.
const indexSchema = z.object({
  buildNumber: z.int().positive(),
  tables: z.record(z.string(), z.object({ jsonl: z.object({ url: z.url() }).optional() })),
});
const sdeRowSchema = z.object({ buildNumber: z.int().positive() });

/** Each request, the largest table (types, about 150 MB before gzip) included, must finish within this time. */
const REQUEST_TIMEOUT_MS = 60_000;

/**
 * Downloads the SDE tables the map and the ship dictionary are made from. The files are sent gzip-encoded
 * (Content-Encoding), which fetch decodes. `fetch` is injected so specs need no network.
 */
export class SdeClient {
  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly indexUrl: string = SDE_LATEST_URL,
  ) {}

  /** Throws SdeDownloadError on an HTTP error, a bad index, or an index and `_sde` that differ. */
  async fetchTables(): Promise<SdeDownload> {
    const parsed = indexSchema.safeParse(parseJson(await this.get(this.indexUrl), "The SDE index"));
    if (!parsed.success) {
      throw new SdeDownloadError(`The SDE index is invalid: ${parsed.error.message}`);
    }
    const index = parsed.data;
    const table = async (name: string) => {
      const url = index.tables[name]?.jsonl?.url;
      if (url === undefined) throw new SdeDownloadError(`The SDE index has no JSONL table ${name}`);
      return parseJsonl(await this.get(url), name);
    };
    const [sdeRows, solarSystems, stargates, regions, constellations, groups, types] =
      await Promise.all([
        table("_sde"),
        table("mapSolarSystems"),
        table("mapStargates"),
        table("mapRegions"),
        table("mapConstellations"),
        table("groups"),
        table("types"),
      ]);

    const build = sdeRows.length === 1 ? sdeRowSchema.safeParse(sdeRows[0]).data : undefined;
    if (build?.buildNumber !== index.buildNumber) {
      throw new SdeDownloadError(
        `The SDE index is build ${String(index.buildNumber)}, but _sde is ${JSON.stringify(sdeRows)}`,
      );
    }
    return { sde: sdeRows[0], solarSystems, stargates, regions, constellations, groups, types };
  }

  private async get(url: string): Promise<string> {
    // Redirects are followed by default. No personal data is sent.
    const response = await this.fetchFn(url, {
      headers: { "User-Agent": "yomawari" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new SdeDownloadError(
        `GET ${url} failed: ${String(response.status)} ${response.statusText}`,
      );
    }
    return response.text();
  }
}

/** One JSON value per line; blank lines are skipped. A bad line throws with its number. */
export function parseJsonl(text: string, source: string): unknown[] {
  const rows: unknown[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    rows.push(parseJson(line, `${source} line ${String(i + 1)}`));
  });
  return rows;
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new SdeDownloadError(`${what} is not JSON`, { cause: error });
  }
}
