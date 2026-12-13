import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { Affiliation } from "../../application/intel/intel-directory.port";

/** ESI endpoint that gives the corporation and alliance of up to 1000 characters. */
export const ESI_AFFILIATION_URL = "https://esi.evetech.net/latest/characters/affiliation/";

const USER_AGENT = "yomawari";
const TIMEOUT_MS = 5_000;
const BATCH_SIZE = 1000;
/** As long as ESI itself keeps an answer. */
export const ESI_AFFILIATION_TTL_MS = 60 * 60_000;
export const ESI_AFFILIATION_PAUSE_MS = 60_000;

const esiAffiliationSchema = z.array(
  z.object({
    character_id: z.int().positive(),
    corporation_id: z.int().positive(),
    alliance_id: z.int().positive().optional(),
  }),
);

/**
 * ESI `POST /characters/affiliation/` with an in-memory cache. A failure leaves the characters out
 * and nothing is asked for a while.
 */
@injectable()
export class EsiAffiliationClient {
  private readonly cache = new Map<number, Affiliation & { readonly expiresAt: number }>();
  private pausedUntil = 0;

  /** `fetchFn` and `now` can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now,
  ) {}

  async affiliationsOf(characterIds: readonly number[]): Promise<ReadonlyMap<number, Affiliation>> {
    const stale = characterIds.filter((id) => (this.cache.get(id)?.expiresAt ?? 0) <= this.now());
    for (let offset = 0; offset < stale.length; offset += BATCH_SIZE) {
      if (this.now() < this.pausedUntil) break;
      await this.ask(stale.slice(offset, offset + BATCH_SIZE));
    }
    const result = new Map<number, Affiliation>();
    for (const id of characterIds) {
      const known = this.cache.get(id);
      if (known) {
        result.set(id, { corporationId: known.corporationId, allianceId: known.allianceId });
      }
    }
    return result;
  }

  private async ask(batch: readonly number[]): Promise<void> {
    try {
      const response = await this.fetchFn(ESI_AFFILIATION_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`answered ${String(response.status)}`);
      const expiresAt = this.now() + ESI_AFFILIATION_TTL_MS;
      for (const row of esiAffiliationSchema.parse(await response.json())) {
        this.cache.set(row.character_id, {
          corporationId: row.corporation_id,
          allianceId: row.alliance_id ?? null,
          expiresAt,
        });
      }
    } catch (error) {
      this.pausedUntil = this.now() + ESI_AFFILIATION_PAUSE_MS;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Could not load affiliations from ESI: ${message}`);
    }
  }
}
