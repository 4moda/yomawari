import { log } from "../../utils/logger";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { TickerSource } from "../../application/activity/ticker-source.port";
import { injectable } from "../../di/injectable";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";

/** ESI endpoints that describe one corporation or alliance: `<url><id>/`. There is no batch form. */
export const ESI_CORPORATIONS_URL = "https://esi.evetech.net/latest/corporations/";
export const ESI_ALLIANCES_URL = "https://esi.evetech.net/latest/alliances/";

const CONCURRENCY = 5;
/** The longest `loadTickers` keeps its caller waiting. */
export const ESI_TICKERS_WAIT_MS = 5_000;
/** After a failure, ESI is left alone this long (it limits how many errors a client may cause). */
export const ESI_TICKERS_RETRY_MS = 60_000;

const tickerSchema = z.object({ ticker: z.string() });

/** Fetches tickers in the background and keeps every answer: a ticker does not change. */
@injectable()
export class EsiTickersClient implements TickerSource {
  /** null: ESI does not know the id. */
  private readonly cache = new Map<number, string | null>();
  /** The addresses still to be asked, by id. */
  private readonly queue = new Map<number, string>();
  private readonly loading = new Set<number>();
  private readonly workers = new Set<Promise<void>>();
  private retryAtMs = 0;

  /** The arguments can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
  ) {}

  knownTickers(
    corporationIds: readonly number[],
    allianceIds: readonly number[],
  ): ReadonlyMap<number, string> {
    const known = new Map<number, string>();
    for (const [url, ids] of [
      [ESI_CORPORATIONS_URL, corporationIds],
      [ESI_ALLIANCES_URL, allianceIds],
    ] as const) {
      for (const id of ids) {
        const ticker = this.cache.get(id);
        if (typeof ticker === "string") known.set(id, ticker);
        else if (ticker === undefined && !this.loading.has(id))
          this.queue.set(id, `${url}${String(id)}/`);
      }
    }
    // Each worker takes its first id off the queue before it waits, so this ends.
    while (this.mayAsk() && this.workers.size < CONCURRENCY && this.queue.size > 0) {
      const worker: Promise<void> = this.work().finally(() => this.workers.delete(worker));
      this.workers.add(worker);
    }
    return known;
  }

  async loadTickers(
    corporationIds: readonly number[],
    allianceIds: readonly number[],
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<number, string>> {
    this.knownTickers(corporationIds, allianceIds); // queues what is missing
    // The workers stop only when the queue is empty (or ESI fails).
    await Promise.race([
      Promise.all(this.workers),
      delay(ESI_TICKERS_WAIT_MS, undefined, { ref: false, signal }).catch((error: unknown) => {
        // The workers are shared. Cancel this wait, not the background requests.
        if (!signal?.aborted) throw error;
      }),
    ]);
    return this.knownTickers(corporationIds, allianceIds);
  }

  private mayAsk(): boolean {
    return this.now().getTime() >= this.retryAtMs;
  }

  private async work(): Promise<void> {
    while (this.mayAsk()) {
      const [next] = this.queue;
      if (next === undefined) break;
      this.queue.delete(next[0]);
      this.loading.add(next[0]);
      await this.load(...next);
      this.loading.delete(next[0]);
    }
  }

  private async load(id: number, url: string): Promise<void> {
    let status: number | undefined;
    try {
      // Background workers are shared across callers, so requests only carry the per-request timeout.
      const response = await this.fetchFn(url, {
        headers: { Accept: "application/json", "User-Agent": ESI_USER_AGENT },
        signal: AbortSignal.timeout(ESI_TIMEOUT_MS),
      });
      status = response.status;
      if (response.status === 404) {
        this.cache.set(id, null);
        return;
      }
      if (!response.ok) throw new Error(`ESI answered ${String(response.status)}`);
      this.cache.set(id, tickerSchema.parse(await response.json()).ticker);
    } catch {
      this.retryAtMs = this.now().getTime() + ESI_TICKERS_RETRY_MS;
      log.warn({ event: "esi_ticker_failed", reason: "request_failed", status });
    }
  }
}
