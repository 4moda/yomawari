import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { ShipGroupSource } from "../../application/activity/ship-group-source.port";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";

/** ESI endpoint that describes one type: `<url><typeId>/`. There is no batch form. */
export const ESI_TYPES_URL = "https://esi.evetech.net/latest/universe/types/";

const CONCURRENCY = 10;
/** After a failure, ESI is left alone this long (it limits how many errors a client may cause). */
export const ESI_TYPES_RETRY_MS = 60_000;

const esiTypeSchema = z.object({ group_id: z.number().int().positive() });

/**
 * ESI `GET /universe/types/{id}/` for the group of a ship type. A type's group does not change and
 * there are only some hundreds of ships, so every answer is kept.
 */
@injectable()
export class EsiShipGroupsClient implements ShipGroupSource {
  /** null: ESI does not know the type. */
  private readonly cache = new Map<number, number | null>();
  private retryAtMs = 0;

  /** The arguments can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async resolveShipGroups(
    shipTypeIds: readonly number[],
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<number, number>> {
    const missing = [...new Set(shipTypeIds)].filter((id) => !this.cache.has(id));
    const worker = async (): Promise<void> => {
      while (!signal?.aborted && this.now().getTime() >= this.retryAtMs) {
        const id = missing.pop();
        if (id === undefined) return;
        await this.load(id, signal);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    const result = new Map<number, number>();
    for (const id of shipTypeIds) {
      const groupId = this.cache.get(id);
      if (typeof groupId === "number") result.set(id, groupId);
    }
    return result;
  }

  private async load(shipTypeId: number, signal?: AbortSignal): Promise<void> {
    try {
      const timeout = AbortSignal.timeout(ESI_TIMEOUT_MS);
      const response = await this.fetchFn(`${ESI_TYPES_URL}${String(shipTypeId)}/`, {
        headers: { Accept: "application/json", "User-Agent": ESI_USER_AGENT },
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
      if (response.status === 404) {
        this.cache.set(shipTypeId, null);
        return;
      }
      if (!response.ok) throw new Error(`ESI answered ${String(response.status)}`);
      this.cache.set(shipTypeId, esiTypeSchema.parse(await response.json()).group_id);
    } catch (error) {
      if (signal?.aborted) return;
      this.retryAtMs = this.now().getTime() + ESI_TYPES_RETRY_MS;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Could not load ship type ${String(shipTypeId)} from ESI: ${message}`);
    }
  }
}
