import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { KillmailSource } from "../application/killmail-source.port";
import {
  createKillmail,
  type Killmail,
  type KillmailParticipantInput,
} from "../domain/killmail.entity";

/** zKillboard endpoint returning killmails from the last hour. */
export const ZKILLBOARD_RECENT_KILLS_URL = "https://zkillboard.com/api/kills/pastSeconds/3600/";

export const ZKILLBOARD_USER_AGENT = "yomawari";
const TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes

const optionalPositiveIdSchema = z
  .number()
  .int()
  .nonnegative()
  .nullable()
  .optional()
  .transform((value) => (value !== null && value !== undefined && value > 0 ? value : null));

const zkbParticipantSchema = z.object({
  character_id: optionalPositiveIdSchema,
  corporation_id: optionalPositiveIdSchema,
  alliance_id: optionalPositiveIdSchema,
  ship_type_id: optionalPositiveIdSchema,
});

const zkbMetaSchema = z.object({
  locationID: z.number().int().positive().optional(),
  hash: z.string().optional(),
  totalValue: z.number().nonnegative().optional(),
  npc: z.boolean().optional(),
  solo: z.boolean().optional(),
  awox: z.boolean().optional(),
});

/**
 * zKillboard recent-kills entries may be minimal (`killmail_id` + `zkb` metadata) or include
 * enriched killmail fields (`solar_system_id`, `killmail_time`, `victim`, `attackers`).
 */
const zkbKillEntrySchema = z.object({
  killmail_id: z.number().int().positive(),
  solar_system_id: z.number().int().positive().optional(),
  killmail_time: z.iso.datetime().optional(),
  victim: zkbParticipantSchema.optional(),
  attackers: z.array(zkbParticipantSchema).optional(),
  zkb: zkbMetaSchema.optional(),
});

/** The shape of a zKillboard killmail list, shared with the per-system client. */
export const zkbKillListSchema = z.array(zkbKillEntrySchema);
type ZkbKillEntry = z.infer<typeof zkbKillEntrySchema>;

const EMPTY_PARTICIPANT: KillmailParticipantInput = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

/** zKillboard returned a non-2xx status. */
export class ZkillboardError extends Error {
  override readonly name = "ZkillboardError";

  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAtMs: number;
}

/**
 * zKillboard anti-corruption layer: fetches recent kills, validates with zod, translates entries
 * that carry a `solar_system_id` into domain `Killmail` entities, and caches for 2 minutes with
 * in-flight deduplication.
 */
@injectable()
export class ZkillboardClient implements KillmailSource {
  private cache: CacheEntry<readonly Killmail[]> | null = null;
  private inFlight: Promise<readonly Killmail[]> | null = null;

  /** `fetchFn` and `now` can be replaced in specs so no request reaches zKillboard. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async fetchRecentKills(since: Date): Promise<readonly Killmail[]> {
    const sinceMs = since.getTime();
    if (!Number.isFinite(sinceMs)) {
      throw new RangeError("since must be a valid Date");
    }
    const kills = await this.loadCachedKills();
    return Object.freeze(kills.filter((kill) => kill.occurredAt.getTime() >= sinceMs));
  }

  private loadCachedKills(): Promise<readonly Killmail[]> {
    const nowMs = this.now().getTime();
    if (this.cache !== null && nowMs < this.cache.expiresAtMs) {
      return Promise.resolve(this.cache.value);
    }
    if (this.inFlight !== null) {
      return this.inFlight;
    }

    const promise = this.loadRecentKills().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = promise;
    return promise;
  }

  private async loadRecentKills(): Promise<readonly Killmail[]> {
    const response = await this.fetchFn(ZKILLBOARD_RECENT_KILLS_URL, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": ZKILLBOARD_USER_AGENT,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ZkillboardError(
        `zKillboard answered ${String(response.status)} at ${ZKILLBOARD_RECENT_KILLS_URL}`,
        response.status,
      );
    }

    const entries = zkbKillListSchema.parse(JSON.parse(text));
    const fetchedAt = new Date(this.now().getTime());
    const kills: Killmail[] = [];

    for (const entry of entries) {
      // Minimal zKillboard payloads omit solar_system_id (locationID is a celestial, not a system).
      if (entry.solar_system_id === undefined) continue;
      kills.push(toKillmail(entry, entry.solar_system_id, fetchedAt));
    }

    const value = Object.freeze(kills);
    this.cache = { value, expiresAtMs: fetchedAt.getTime() + CACHE_TTL_MS };
    return value;
  }
}

/** Translates one entry; `fetchedAt` stands in for a missing `killmail_time`. */
export function toKillmail(entry: ZkbKillEntry, systemId: number, fetchedAt: Date): Killmail {
  return createKillmail({
    id: entry.killmail_id,
    occurredAt: entry.killmail_time !== undefined ? new Date(entry.killmail_time) : fetchedAt,
    systemId,
    victim: entry.victim !== undefined ? toParticipant(entry.victim) : EMPTY_PARTICIPANT,
    attackers: (entry.attackers ?? []).map(toParticipant),
    totalValue: entry.zkb?.totalValue ?? 0,
  });
}

function toParticipant(raw: z.infer<typeof zkbParticipantSchema>): KillmailParticipantInput {
  return {
    characterId: raw.character_id,
    corporationId: raw.corporation_id,
    allianceId: raw.alliance_id,
    shipTypeId: raw.ship_type_id,
    shipGroupId: null,
  };
}
