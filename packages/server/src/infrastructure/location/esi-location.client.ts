import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId, type SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { LocationSource } from "../../application/location/location-source.port";
import { deleteExpired, ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";

const ESI_BASE_URL = "https://esi.evetech.net/latest";
/** ESI's cache time for the location, used when it sends no usable `Expires`. */
const DEFAULT_CACHE_TTL_MS = 5_000;
/** A far-off `Expires` (or a slow local clock) must not freeze the position. */
const MAX_CACHE_TTL_MS = 60_000;

const locationSchema = z.object({ solar_system_id: z.number().int().positive() });

const esiErrorBodySchema = z.object({ error: z.string() });

/** ESI returned a non-2xx status for a location request. */
export class EsiLocationError extends Error {
  override readonly name = "EsiLocationError";

  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface CacheEntry {
  readonly systemId: SystemId;
  readonly expiresAtMs: number;
}

/**
 * ESI anti-corruption layer for Location. Caches each character's system until ESI's `Expires`,
 * with in-flight deduplication, so several open tabs make one request.
 */
@injectable()
export class EsiLocationClient implements LocationSource {
  private readonly cache = new Map<CharacterId, CacheEntry>();
  private readonly inFlight = new Map<CharacterId, Promise<SystemId>>();

  /** `fetchFn` and `now` can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
  ) {}

  fetchSystemId(characterId: CharacterId, accessToken: string): Promise<SystemId> {
    const cached = this.cache.get(characterId);
    if (cached !== undefined && this.now().getTime() < cached.expiresAtMs) {
      return Promise.resolve(cached.systemId);
    }
    const pending = this.inFlight.get(characterId);
    if (pending !== undefined) return pending;

    const promise = this.load(characterId, accessToken).finally(() => {
      this.inFlight.delete(characterId);
    });
    this.inFlight.set(characterId, promise);
    return promise;
  }

  private async load(characterId: CharacterId, accessToken: string): Promise<SystemId> {
    const url = `${ESI_BASE_URL}/characters/${String(characterId)}/location/`;
    const response = await this.fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": ESI_USER_AGENT,
      },
      signal: AbortSignal.timeout(ESI_TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) {
      const parsed = esiErrorBodySchema.safeParse(safeJson(text));
      const detail = parsed.success ? ` (${parsed.data.error})` : "";
      throw new EsiLocationError(
        `ESI answered ${String(response.status)}${detail} at ${url}`,
        response.status,
      );
    }
    const systemId = toSystemId(locationSchema.parse(JSON.parse(text)).solar_system_id);
    const nowMs = this.now().getTime();
    const expires = Date.parse(response.headers.get("expires") ?? "");
    deleteExpired(this.cache, nowMs);
    this.cache.set(characterId, {
      systemId,
      expiresAtMs: Number.isFinite(expires)
        ? Math.min(expires, nowMs + MAX_CACHE_TTL_MS)
        : nowMs + DEFAULT_CACHE_TTL_MS,
    });
    return systemId;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
