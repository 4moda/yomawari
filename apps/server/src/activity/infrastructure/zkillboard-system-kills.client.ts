import { injectable } from "../../di/injectable";
import type { SystemId } from "../../shared-kernel/system-id.value";
import type { SystemKillSource } from "../application/system-kill-source.port";
import type { Killmail } from "../domain/killmail.entity";
import {
  toKillmail,
  ZKILLBOARD_USER_AGENT,
  zkbKillListSchema,
  ZkillboardError,
} from "./zkillboard.client";

/** Followed by `<systemId>/`: the latest killmails of one system, ESI fields included. */
export const ZKILLBOARD_SYSTEM_KILLS_URL = "https://zkillboard.com/api/kills/systemID/";

const TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_SYSTEMS = 100;
/** zKillboard asks clients to space requests out. */
const REQUEST_GAP_MS = 1000;
/** How long to stay away after a 429 without a usable `Retry-After`. */
const DEFAULT_RETRY_AFTER_SECONDS = 60;

interface CacheEntry {
  readonly kills: readonly Killmail[];
  readonly expiresAtMs: number;
}

/**
 * zKillboard anti-corruption layer for one system's killmails: cached per system for 5 minutes,
 * overlapping requests shared, requests at least a second apart, and none while a 429's
 * `Retry-After` runs.
 */
@injectable()
export class ZkillboardSystemKillsClient implements SystemKillSource {
  private readonly cache = new Map<SystemId, CacheEntry>();
  private readonly inFlight = new Map<SystemId, Promise<readonly Killmail[]>>();
  private nextRequestAtMs = 0;
  private blockedUntilMs = 0;

  /** The arguments can be replaced in specs so no request reaches zKillboard. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  fetchSystemKills(systemId: SystemId): Promise<readonly Killmail[]> {
    const cached = this.cache.get(systemId);
    if (cached !== undefined && this.now().getTime() < cached.expiresAtMs) {
      return Promise.resolve(cached.kills);
    }
    let pending = this.inFlight.get(systemId);
    if (pending === undefined) {
      pending = this.load(systemId).finally(() => {
        this.inFlight.delete(systemId);
      });
      this.inFlight.set(systemId, pending);
    }
    return pending;
  }

  private async load(systemId: SystemId): Promise<readonly Killmail[]> {
    await this.waitForTurn();
    const url = `${ZKILLBOARD_SYSTEM_KILLS_URL}${String(systemId)}/`;
    // fetch asks for a compressed answer by itself, as zKillboard wants.
    const response = await this.fetchFn(url, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": ZKILLBOARD_USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 429) {
        const seconds = Number(response.headers.get("retry-after"));
        const wait = seconds > 0 ? seconds : DEFAULT_RETRY_AFTER_SECONDS;
        this.blockedUntilMs = this.now().getTime() + wait * 1000;
      }
      throw new ZkillboardError(
        `zKillboard answered ${String(response.status)} at ${url}`,
        response.status,
      );
    }

    // An error can come as a JSON object with status 200; the schema refuses it.
    const entries = zkbKillListSchema.parse(JSON.parse(text));
    const fetchedAt = this.now();
    const kills = Object.freeze(
      entries
        // Without a time and a victim there is nothing to show.
        .filter((entry) => entry.killmail_time !== undefined && entry.victim !== undefined)
        .map((entry) => toKillmail(entry, systemId, fetchedAt)),
    );
    this.remember(systemId, { kills, expiresAtMs: fetchedAt.getTime() + CACHE_TTL_MS });
    return kills;
  }

  private remember(systemId: SystemId, entry: CacheEntry): void {
    this.cache.delete(systemId); // so that it is the newest in the Map's order
    this.cache.set(systemId, entry);
    const oldest = this.cache.keys().next();
    if (this.cache.size > CACHE_MAX_SYSTEMS && !oldest.done) this.cache.delete(oldest.value);
  }

  /** Waits for this request's slot; throws while zKillboard has asked us to stay away. */
  private async waitForTurn(): Promise<void> {
    this.refuseWhileBlocked();
    const nowMs = this.now().getTime();
    const atMs = Math.max(nowMs, this.nextRequestAtMs);
    this.nextRequestAtMs = atMs + REQUEST_GAP_MS;
    if (atMs > nowMs) {
      await this.sleep(atMs - nowMs);
      this.refuseWhileBlocked(); // a 429 may have arrived during the wait
    }
  }

  private refuseWhileBlocked(): void {
    if (this.now().getTime() < this.blockedUntilMs) {
      throw new ZkillboardError("zKillboard rate limit: waiting before the next request", 429);
    }
  }
}
