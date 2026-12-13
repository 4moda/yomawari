import { SYSTEM_KILLS_MAX } from "@yomawari/shared/activity";
import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { SystemId } from "../../shared-kernel/system-id.value";
import type {
  SystemKillmail,
  SystemKillSource,
} from "../../application/activity/system-kill-source.port";
import {
  toKillmail,
  ZKILLBOARD_USER_AGENT,
  zkbKillEntrySchema,
  ZkillboardError,
} from "./zkillboard.client";

/** Followed by `<systemId>/`: the latest killmails of one system, ESI fields included. */
export const ZKILLBOARD_SYSTEM_KILLS_URL = "https://zkillboard.com/api/kills/systemID/";

const TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_SYSTEMS = 100;
/** zKillboard asks clients to space requests out. */
const REQUEST_GAP_MS = 1000;
/** A request that would have to wait longer than this for its turn is refused. */
const MAX_WAIT_MS = 5000;
/** How long to stay away after a 429 without a usable `Retry-After`. */
const DEFAULT_RETRY_AFTER_SECONDS = 60;

/** The list as a whole; its entries are checked one by one. */
const listSchema = z.array(z.unknown());

/** Too many requests are already waiting for their turn. */
export class ZkillboardBusyError extends Error {
  override readonly name = "ZkillboardBusyError";
}

/** A system's last answer: its kills, or the error of a request that failed. */
type CacheEntry = { readonly expiresAtMs: number } & (
  { readonly kills: readonly SystemKillmail[] } | { readonly error: Error }
);

/**
 * zKillboard anti-corruption layer for one system's killmails: the newest ones, cached per system
 * for 5 minutes (a failed request too, so that reloading panels do not retry), overlapping requests
 * shared, requests at least a second apart with a short queue,
 * and none while a 429's `Retry-After` runs.
 */
@injectable()
export class ZkillboardSystemKillsClient implements SystemKillSource {
  private readonly cache = new Map<SystemId, CacheEntry>();
  private readonly inFlight = new Map<SystemId, Promise<readonly SystemKillmail[]>>();
  private nextRequestAtMs = 0;
  private blockedUntilMs = 0;

  /** The arguments can be replaced in specs so no request reaches zKillboard. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  fetchSystemKills(systemId: SystemId): Promise<readonly SystemKillmail[]> {
    const cached = this.cache.get(systemId);
    if (cached !== undefined && this.now().getTime() < cached.expiresAtMs) {
      return "kills" in cached ? Promise.resolve(cached.kills) : Promise.reject(cached.error);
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

  private async load(systemId: SystemId): Promise<readonly SystemKillmail[]> {
    // Outside the try: a refused turn sends no request, so there is nothing to remember.
    await this.waitForTurn();
    try {
      return await this.request(systemId);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      this.remember(systemId, { error: failure, expiresAtMs: this.now().getTime() + CACHE_TTL_MS });
      throw failure;
    }
  }

  private async request(systemId: SystemId): Promise<readonly SystemKillmail[]> {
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
    const entries = listSchema.parse(JSON.parse(text));
    const fetchedAt = this.now();
    const usable = entries.flatMap((entry) => toSystemKillmail(entry, systemId, fetchedAt));
    // Entries we cannot read must not look like a quiet system.
    if (entries.length > 0 && usable.length === 0) {
      throw new ZkillboardError(`zKillboard sent no readable killmail at ${url}`);
    }
    const kills = Object.freeze(
      usable
        .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
        .slice(0, SYSTEM_KILLS_MAX),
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
    if (atMs - nowMs > MAX_WAIT_MS) {
      throw new ZkillboardBusyError("Too many zKillboard requests are waiting");
    }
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

/** One entry as a kill of the list, or none when it is malformed or has no time or victim. */
function toSystemKillmail(raw: unknown, systemId: SystemId, fetchedAt: Date): SystemKillmail[] {
  const parsed = zkbKillEntrySchema.safeParse(raw);
  if (!parsed.success) return [];
  const entry = parsed.data;
  if (entry.killmail_time === undefined || entry.victim === undefined) return [];
  const { id, occurredAt, victim, attackers, totalValue } = toKillmail(entry, systemId, fetchedAt);
  return [{ id, occurredAt, victim, totalValue, attackerCount: attackers.length }];
}
