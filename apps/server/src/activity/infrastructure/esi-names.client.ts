import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { EntityNameSource } from "../application/entity-name-source.port";

/** ESI endpoint that names up to 1000 ids of any kind at once. */
export const ESI_NAMES_URL = "https://esi.evetech.net/latest/universe/names/";

const USER_AGENT = "yomawari";
const TIMEOUT_MS = 10_000;
const BATCH_SIZE = 1000;
/** Names rarely change, so they are kept until there are too many. */
const CACHE_MAX_NAMES = 5000;

const esiNamesSchema = z.array(z.object({ id: z.number().int().positive(), name: z.string() }));

/**
 * ESI `POST /universe/names/` with an in-memory cache. A failure is logged and leaves those ids
 * without a name (ESI refuses a whole batch when one id in it is unknown).
 */
@injectable()
export class EsiNamesClient implements EntityNameSource {
  private readonly cache = new Map<number, string>();

  /** `fetchFn` can be replaced in specs so no request reaches ESI. */
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async resolveNames(ids: readonly number[]): Promise<ReadonlyMap<number, string>> {
    const result = new Map<number, string>();
    const missing: number[] = [];
    for (const id of new Set(ids)) {
      const name = this.cache.get(id);
      if (name === undefined) missing.push(id);
      else result.set(id, name);
    }

    for (let offset = 0; offset < missing.length; offset += BATCH_SIZE) {
      const batch = await this.fetchBatch(missing.slice(offset, offset + BATCH_SIZE));
      for (const { id, name } of batch) {
        if (this.cache.size >= CACHE_MAX_NAMES) this.cache.clear();
        this.cache.set(id, name);
        result.set(id, name);
      }
    }
    return result;
  }

  private async fetchBatch(ids: readonly number[]): Promise<z.infer<typeof esiNamesSchema>> {
    try {
      const response = await this.fetchFn(ESI_NAMES_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify(ids),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        console.warn(`ESI /universe/names/ answered ${String(response.status)}`);
        return [];
      }
      return esiNamesSchema.parse(await response.json());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Could not load names from ESI: ${message}`);
      return [];
    }
  }
}
