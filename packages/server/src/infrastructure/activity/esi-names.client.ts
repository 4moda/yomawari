import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { EntityNameSource } from "../../application/activity/entity-name-source.port";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";

/** ESI endpoint that names up to 1000 ids of any kind at once. */
export const ESI_NAMES_URL = "https://esi.evetech.net/latest/universe/names/";

const BATCH_SIZE = 1000;
/** Names rarely change, so they are kept until there are too many: the pilots, corporations and
 * alliances of the map's recent kills are thousands. */
const CACHE_MAX_NAMES = 50_000;
/** The most refused requests one call makes while it looks for unknown ids (ESI limits errors). */
export const ESI_NAMES_MAX_REFUSALS = 40;
/** How long nothing is asked after ESI says to slow down (420, 429) without saying how long. */
export const ESI_NAMES_PAUSE_MS = 60_000;

const esiNamesSchema = z.array(z.object({ id: z.number().int().positive(), name: z.string() }));

/**
 * ESI `POST /universe/names/` with an in-memory cache. ESI refuses a whole batch (404) when one id
 * in it is unknown, so a refused batch is split until that id is found; it is remembered as
 * nameless. An id already being asked for is waited for, not asked again, and after 420 or 429
 * nothing is asked until the time ESI gives. Other failures are logged and leave the ids without a
 * name for this call.
 */
@injectable()
export class EsiNamesClient implements EntityNameSource {
  /** null: ESI does not know the id. */
  private readonly cache = new Map<number, string | null>();

  /** The request under way for an id, so that callers at the same time share it. */
  private readonly pending = new Map<number, Promise<ReadonlyMap<number, string>>>();

  private pausedUntil = 0;

  /** `fetchFn` and `now` can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now,
  ) {}

  async resolveNames(
    ids: readonly number[],
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<number, string>> {
    const result = new Map<number, string>();
    const unknown: number[] = [];
    const waits = new Set<Promise<ReadonlyMap<number, string>>>();
    const wanted = new Set(ids);
    for (const id of wanted) {
      const name = this.cache.get(id);
      const underWay = this.pending.get(id);
      if (name !== undefined) {
        if (name !== null) result.set(id, name);
      } else if (underWay !== undefined) waits.add(underWay);
      else unknown.push(id);
    }

    if (unknown.length > 0 && !signal?.aborted) {
      const load = this.load(unknown, signal).finally(() => {
        for (const id of unknown) this.pending.delete(id);
      });
      for (const id of unknown) this.pending.set(id, load);
      waits.add(load);
    }
    for (const names of await Promise.all(waits)) {
      for (const [id, name] of names) if (wanted.has(id)) result.set(id, name);
    }
    return result;
  }

  private async load(
    ids: readonly number[],
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<number, string>> {
    const result = new Map<number, string>();
    const budget = { refusals: ESI_NAMES_MAX_REFUSALS };
    for (let offset = 0; offset < ids.length; offset += BATCH_SIZE) {
      if (signal?.aborted) break;
      const batch = await this.fetchBatch(ids.slice(offset, offset + BATCH_SIZE), budget, signal);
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
    signal?: AbortSignal,
  ): Promise<z.infer<typeof esiNamesSchema>> {
    if (signal?.aborted || budget.refusals <= 0 || this.now() < this.pausedUntil) return [];
    try {
      const timeout = AbortSignal.timeout(ESI_TIMEOUT_MS);
      const response = await this.fetchFn(ESI_NAMES_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": ESI_USER_AGENT,
        },
        body: JSON.stringify(ids),
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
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
          ...(await this.fetchBatch(ids.slice(0, half), budget, signal)),
          ...(await this.fetchBatch(ids.slice(half), budget, signal)),
        ];
      }
      if (response.status === 420 || response.status === 429) {
        const seconds = Number(
          response.headers.get("retry-after") ??
            response.headers.get("x-esi-error-limit-reset") ??
            NaN,
        );
        this.pausedUntil = this.now() + (seconds > 0 ? seconds * 1000 : ESI_NAMES_PAUSE_MS);
      }
      if (!response.ok) {
        console.warn(`ESI /universe/names/ answered ${String(response.status)}`);
        return [];
      }
      return esiNamesSchema.parse(await response.json());
    } catch (error) {
      if (signal?.aborted) return [];
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Could not load names from ESI: ${message}`);
      return [];
    }
  }
}
