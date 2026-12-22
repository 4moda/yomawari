import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { ActivitySource } from "../../application/activity/activity-source.port";
import {
  createSystemActivity,
  type SystemActivity,
} from "@yomawari/shared/domain/activity/system-activity.value";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";

/** Base URL for CCP's EVE Swagger Interface (ESI). */
export const ESI_ACTIVITY_BASE_URL = "https://esi.evetech.net/latest";

const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

const esiSystemJumpsSchema = z.array(
  z.object({
    system_id: z.number().int().positive(),
    ship_jumps: z.number().int().nonnegative(),
  }),
);

const esiSystemKillsSchema = z.array(
  z.object({
    system_id: z.number().int().positive(),
    ship_kills: z.number().int().nonnegative(),
    pod_kills: z.number().int().nonnegative(),
    npc_kills: z.number().int().nonnegative(),
  }),
);

const esiErrorBodySchema = z.object({ error: z.string() });

/** ESI returned a non-2xx status for an Activity request. */
export class EsiActivityError extends Error {
  override readonly name = "EsiActivityError";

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

interface JsonResponse {
  readonly json: unknown;
  readonly headers: Headers;
}

/**
 * ESI anti-corruption layer for Activity: fetches `/universe/system_jumps/` and
 * `/universe/system_kills/` in parallel, validates with zod, merges into domain `SystemActivity`
 * values, and caches in memory honoring `Expires` with in-flight deduplication.
 */
@injectable()
export class EsiActivityClient implements ActivitySource {
  private cache: CacheEntry<readonly SystemActivity[]> | null = null;
  private inFlight: Promise<readonly SystemActivity[]> | null = null;

  /** `fetchFn` and `now` can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
  ) {}

  fetchSystemActivity(): Promise<readonly SystemActivity[]> {
    const nowMs = this.now().getTime();
    if (this.cache !== null && nowMs < this.cache.expiresAtMs) {
      return Promise.resolve(this.cache.value);
    }
    if (this.inFlight !== null) {
      return this.inFlight;
    }

    const promise = this.loadSystemActivity().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = promise;
    return promise;
  }

  private async loadSystemActivity(): Promise<readonly SystemActivity[]> {
    const [jumpsRes, killsRes] = await Promise.all([
      this.getJson(`${ESI_ACTIVITY_BASE_URL}/universe/system_jumps/`),
      this.getJson(`${ESI_ACTIVITY_BASE_URL}/universe/system_kills/`),
    ]);

    const jumps = esiSystemJumpsSchema.parse(jumpsRes.json);
    const kills = esiSystemKillsSchema.parse(killsRes.json);
    const observedAt = new Date(this.now().getTime());

    const merged = new Map<
      number,
      { shipJumps: number; shipKills: number; podKills: number; npcKills: number }
    >();
    for (const entry of jumps) {
      const current = merged.get(entry.system_id) ?? {
        shipJumps: 0,
        shipKills: 0,
        podKills: 0,
        npcKills: 0,
      };
      current.shipJumps += entry.ship_jumps;
      merged.set(entry.system_id, current);
    }
    for (const entry of kills) {
      const current = merged.get(entry.system_id) ?? {
        shipJumps: 0,
        shipKills: 0,
        podKills: 0,
        npcKills: 0,
      };
      current.shipKills += entry.ship_kills;
      current.podKills += entry.pod_kills;
      current.npcKills += entry.npc_kills;
      merged.set(entry.system_id, current);
    }

    const value = Object.freeze(
      [...merged.entries()]
        .sort(([a], [b]) => a - b)
        .map(([systemId, counts]) =>
          createSystemActivity({
            systemId,
            shipJumps: counts.shipJumps,
            shipKills: counts.shipKills,
            podKills: counts.podKills,
            npcKills: counts.npcKills,
            observedAt,
          }),
        ),
    );

    const nowMs = observedAt.getTime();
    const expiresAtMs = Math.min(
      parseExpiresMs(jumpsRes.headers.get("expires"), nowMs, DEFAULT_CACHE_TTL_MS),
      parseExpiresMs(killsRes.headers.get("expires"), nowMs, DEFAULT_CACHE_TTL_MS),
    );
    this.cache = expiresAtMs > nowMs ? { value, expiresAtMs } : null;
    return value;
  }

  private async getJson(url: string): Promise<JsonResponse> {
    const response = await this.fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": ESI_USER_AGENT,
      },
      signal: AbortSignal.timeout(ESI_TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) {
      const parsed = esiErrorBodySchema.safeParse(safeJson(text));
      const detail = parsed.success ? ` (${parsed.data.error})` : "";
      throw new EsiActivityError(
        `ESI answered ${String(response.status)}${detail} at ${url}`,
        response.status,
      );
    }
    return { json: JSON.parse(text), headers: response.headers };
  }
}

function parseExpiresMs(header: string | null, nowMs: number, fallbackTtlMs: number): number {
  if (header !== null) {
    const parsed = Date.parse(header);
    if (Number.isFinite(parsed)) return parsed;
  }
  return nowMs + fallbackTtlMs;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
