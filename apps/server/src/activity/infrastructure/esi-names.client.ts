import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { EntityNameSource } from "../application/entity-name-source.port";

/** ESI endpoint that names up to 1000 ids of any kind at once. */
export const ESI_NAMES_URL = "https://esi.evetech.net/latest/universe/names/";

const USER_AGENT = "yomawari";
const TIMEOUT_MS = 10_000;
const BATCH_SIZE = 1000;
/** Names rarely change, so they are kept until there are too many: the pilots, corporations and
 * alliances of the map's recent kills are thousands. */
const CACHE_MAX_NAMES = 50_000;
/** The most refused requests one call makes while it looks for unknown ids (ESI limits errors). */
export const ESI_NAMES_MAX_REFUSALS = 40;

const esiNamesSchema = z.array(z.object({ id: z.number().int().positive(), name: z.string() }));

/**
 * ESI `POST /universe/names/` with an in-memory cache. ESI refuses a whole batch (404) when one id
 * in it is unknown, so a refused batch is split until that id is found; it is remembered as
 * nameless. Other failures are logged and leave the ids without a name for this call.
 */
@injectable()
export class EsiNamesClient implements EntityNameSource {
  /** null: ESI does not know the id. */
  private readonly cache = new Map<number, string | null>();

  /** `fetchFn` can be replaced in specs so no request reaches ESI. */
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async resolveNames(ids: readonly number[]): Promise<ReadonlyMap<number, string>> {
    const result = new Map<number, string>();
    const missing: number[] = [];
    for (const id of new Set(ids)) {
      const name = this.cache.get(id);
      if (name === undefined) missing.push(id);
      else if (name !== null) result.set(id, name);
    }

    const budget = { refusals: ESI_NAMES_MAX_REFUSALS };
    for (let offset = 0; offset < missing.length; offset += BATCH_SIZE) {
      const batch = await this.fetchBatch(missing.slice(offset, offset + BATCH_SIZE), budget);
      for (const { id, name } of batch) {
        this.remember(id, name);
        result.set(id, name);
      }
    }
    return result;
  }

  private remember(id: number, name: string | null): void {
    if (this.cache.size >= CACHE_MAX_NAMES) this.cache.clear();
    this.cache.set(id, name);
  }

  private async fetchBatch(
    ids: readonly number[],
    budget: { refusals: number },
  ): Promise<z.infer<typeof esiNamesSchema>> {
    if (budget.refusals <= 0) return [];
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
      if (response.status === 404) {
        budget.refusals -= 1;
        const [first] = ids;
        if (ids.length === 1 && first !== undefined) {
          console.warn(`ESI /universe/names/ does not know id ${String(first)}`);
          this.remember(first, null);
          return [];
        }
        const half = Math.ceil(ids.length / 2);
        return [
          ...(await this.fetchBatch(ids.slice(0, half), budget)),
          ...(await this.fetchBatch(ids.slice(half), budget)),
        ];
      }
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
