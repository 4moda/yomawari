import { z } from "zod";
import { injectable } from "../../di/injectable";
import {
  toCharacterId,
  type CharacterId,
} from "@yomawari/shared/domain/shared-kernel/character-id.value";
interface ResolvedCharacter {
  readonly id: CharacterId;
  readonly name: string;
}
import {
  createPilotProfile,
  SECURITY_STATUS_MAX,
  SECURITY_STATUS_MIN,
  type PilotProfile,
} from "@yomawari/shared/domain/pilot/pilot-profile.entity";
import { deleteExpired, ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";

/** Base URL for CCP's EVE Swagger Interface (ESI). */
export const ESI_PILOT_BASE_URL = "https://esi.evetech.net/latest";

/** Maximum character names sent per `POST /universe/ids/` request. */
export const ESI_IDS_BATCH_SIZE = 500;

const NAME_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_PROFILE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

const esiUniverseIdsSchema = z.object({
  characters: z
    .array(
      z.object({
        id: z.number().int().positive(),
        name: z.string().min(1),
      }),
    )
    .optional(),
});

const esiCharacterSchema = z.object({
  name: z.string().min(1),
  corporation_id: z.number().int().positive(),
  alliance_id: z.number().int().positive().nullable().optional(),
  birthday: z.iso.datetime(),
  security_status: z.number().optional(),
});

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAtMs: number;
}

/**
 * Anti-corruption client for Pilot data: resolves names via ESI `POST /universe/ids/`, loads
 * public character profiles via ESI `GET /characters/{id}/`, and loads combat records via
 * Caches in memory with in-flight deduplication
 * and degrades gracefully to `null` / partial maps on upstream errors.
 */
@injectable()
export class EsiPilotClient {
  private readonly nameCache = new Map<string, CacheEntry<ResolvedCharacter>>();
  private readonly profileCache = new Map<CharacterId, CacheEntry<PilotProfile>>();
  private readonly profileInFlight = new Map<CharacterId, Promise<PilotProfile | null>>();
  private readonly gracefulProfiles = new Map<CharacterId, Promise<PilotProfile | null>>();

  /** `fetchFn` and `now` can be replaced in specs so no request leaves the process. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async resolveCharacterIds(
    names: readonly string[],
    strict = false,
  ): Promise<ReadonlyMap<string, ResolvedCharacter>> {
    const result = new Map<string, ResolvedCharacter>();
    const missingByKey = new Map<string, string>();
    const nowMs = this.now().getTime();

    for (const raw of names) {
      const trimmed = raw.trim();
      if (trimmed === "") continue;
      const key = trimmed.toLowerCase();
      if (result.has(key) || missingByKey.has(key)) continue;

      const cached = this.nameCache.get(key);
      if (cached !== undefined && nowMs < cached.expiresAtMs) {
        result.set(key, cached.value);
      } else {
        missingByKey.set(key, trimmed);
      }
    }

    const toFetch = [...missingByKey.values()];
    for (let offset = 0; offset < toFetch.length; offset += ESI_IDS_BATCH_SIZE) {
      const batch = toFetch.slice(offset, offset + ESI_IDS_BATCH_SIZE);
      const resolved = await this.fetchUniverseIdsBatch(batch, strict);
      const fetchedAtMs = this.now().getTime();
      const expiresAtMs = fetchedAtMs + NAME_CACHE_TTL_MS;
      deleteExpired(this.nameCache, fetchedAtMs);
      for (const character of resolved) {
        const key = character.name.toLowerCase();
        this.nameCache.set(key, { value: character, expiresAtMs });
        result.set(key, character);
      }
    }

    return result;
  }

  fetchPilotProfile(characterId: CharacterId): Promise<PilotProfile | null> {
    const pending = this.gracefulProfiles.get(characterId);
    if (pending !== undefined) return pending;
    const promise = this.fetchPilotProfileStrict(characterId)
      .catch((error: unknown) => {
        console.warn(`Could not load pilot profile ${String(characterId)}: ${messageOf(error)}`);
        return null;
      })
      .finally(() => this.gracefulProfiles.delete(characterId));
    this.gracefulProfiles.set(characterId, promise);
    return promise;
  }

  /** Returns null for an unknown character and rejects when ESI is unavailable. */
  fetchPilotProfileStrict(characterId: CharacterId): Promise<PilotProfile | null> {
    const nowMs = this.now().getTime();
    const cached = this.profileCache.get(characterId);
    if (cached !== undefined && nowMs < cached.expiresAtMs) {
      return Promise.resolve(cached.value);
    }
    const pending = this.profileInFlight.get(characterId);
    if (pending !== undefined) {
      return pending;
    }

    const promise = this.loadPilotProfile(characterId).finally(() => {
      this.profileInFlight.delete(characterId);
    });
    this.profileInFlight.set(characterId, promise);
    return promise;
  }

  private async fetchUniverseIdsBatch(
    names: readonly string[],
    strict: boolean,
  ): Promise<ResolvedCharacter[]> {
    const url = `${ESI_PILOT_BASE_URL}/universe/ids/`;
    try {
      const response = await this.fetchFn(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": ESI_USER_AGENT,
        },
        body: JSON.stringify(names),
        signal: AbortSignal.timeout(ESI_TIMEOUT_MS),
      });
      const text = await response.text();
      if (!response.ok) {
        if (strict) throw new Error(`ESI /universe/ids/ answered ${String(response.status)}`);
        console.warn(`ESI /universe/ids/ answered ${String(response.status)}`);
        return [];
      }
      const parsed = esiUniverseIdsSchema.parse(JSON.parse(text));
      return (parsed.characters ?? []).map((character) =>
        Object.freeze({ id: toCharacterId(character.id), name: character.name }),
      );
    } catch (error) {
      if (strict) throw error;
      console.warn(`Could not resolve character IDs from ESI: ${messageOf(error)}`);
      return [];
    }
  }

  private async loadPilotProfile(characterId: CharacterId): Promise<PilotProfile | null> {
    const url = `${ESI_PILOT_BASE_URL}/characters/${String(characterId)}/`;
    const response = await this.fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": ESI_USER_AGENT,
      },
      signal: AbortSignal.timeout(ESI_TIMEOUT_MS),
    });
    const text = await response.text();
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(
        `ESI character profile ${String(characterId)} answered ${String(response.status)}`,
      );
    }
    const parsed = esiCharacterSchema.parse(JSON.parse(text));
    const clampedSec = Math.max(
      SECURITY_STATUS_MIN,
      Math.min(SECURITY_STATUS_MAX, parsed.security_status ?? 0),
    );
    const profile = createPilotProfile({
      characterId,
      name: parsed.name,
      corporationId: parsed.corporation_id,
      allianceId: parsed.alliance_id ?? null,
      birthday: new Date(parsed.birthday),
      securityStatus: clampedSec,
    });

    const nowMs = this.now().getTime();
    const expiresAtMs = parseExpiresMs(
      response.headers.get("expires"),
      nowMs,
      DEFAULT_PROFILE_CACHE_TTL_MS,
    );
    deleteExpired(this.profileCache, nowMs);
    if (expiresAtMs > nowMs) {
      this.profileCache.set(characterId, { value: profile, expiresAtMs });
    } else {
      this.profileCache.delete(characterId);
    }
    return profile;
  }
}

function parseExpiresMs(header: string | null, nowMs: number, fallbackTtlMs: number): number {
  if (header !== null) {
    const parsed = Date.parse(header);
    if (Number.isFinite(parsed)) return parsed;
  }
  return nowMs + fallbackTtlMs;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
