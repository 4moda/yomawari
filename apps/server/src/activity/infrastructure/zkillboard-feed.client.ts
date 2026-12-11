import { z } from "zod";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { KillmailSource } from "../application/killmail-source.port";
import type { Killmail } from "../domain/killmail.entity";
import {
  toKillmail,
  ZKILLBOARD_USER_AGENT,
  zkbKillEntrySchema,
  ZkillboardError,
} from "./zkillboard.client";

/**
 * zKillboard's live feed, R2Z2 (ADR 0014): numbered files, one killmail each. `sequence.json`
 * gives a recent number; `<number>.json` answers 404 until that killmail exists.
 * Rules: https://zkillboard.com/api/docs/
 */
export const R2Z2_URL = "https://r2z2.zkillboard.com/ephemeral/";

/** History kept in memory: gang detection looks back 2 hours, activity 1 hour. */
export const FEED_RETENTION_MS = 2 * 60 * 60 * 1000;
/** Between requests: 5 a second, a third of what R2Z2 allows one IP address. */
export const FEED_REQUEST_GAP_MS = 200;
/** R2Z2 asks for at least 6 seconds before asking again for a file that was not there. */
export const FEED_TIP_WAIT_MS = 6000;
/** After this many 404s in a row (a minute), check that the number is not simply missing. */
const MISSES_BEFORE_CHECK = 10;
/** Without a good answer for this long, the history no longer counts as current. */
const STALE_AFTER_MS = 10 * 60 * 1000;
const MAX_BACKOFF_MS = 5 * 60 * 1000;
/** R2Z2 bans for an hour; used when a 403 or 429 comes without `Retry-After`. */
const BANNED_WAIT_MS = 60 * 60 * 1000;
/** A bound on memory, several times what 2 busy hours hold. */
const MAX_KILLS = 20_000;
const TIMEOUT_MS = 10_000;

const sequenceSchema = z.object({ sequence: z.number().int().positive() });

const fileSchema = z.object({
  killmail_id: z.number().int().positive(),
  /** The killmail as ESI gives it. */
  esi: z.record(z.string(), z.unknown()),
  zkb: z.unknown(),
  /** Unix seconds: when zKillboard published the file (`killmail_time` can be much older). */
  uploaded_at: z.number().int().positive(),
});

/**
 * Follows the feed in the background and answers `KillmailSource` from memory. `start()` begins at
 * the newest killmail, then fills the last 2 hours backwards while it keeps up with new ones.
 * Nothing is requested until `start()` is called.
 */
@injectable()
export class ZkillboardFeedClient implements KillmailSource {
  private readonly kills = new Map<number, Killmail>();
  /** The next new file to read; null until `sequence.json` has been read. */
  private next: number | null = null;
  /** The next old file to read; null when the history is filled. */
  private older: number | null = null;
  /** Publish time of the oldest file read: how far back the history reaches. */
  private oldestMs: number | null = null;
  private lastAnswerMs = 0;
  private tipRetryAtMs = 0;
  private misses = 0;
  private failures = 0;
  private running = false;

  /** The arguments can be replaced in specs so no request reaches zKillboard. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.run();
  }

  stop(): void {
    this.running = false;
  }

  /** Rejects while there is no current data, so that it does not look like "no kills". */
  fetchRecentKills(since: Date): Promise<readonly Killmail[]> {
    if (this.historySince() === null) {
      return Promise.reject(new ZkillboardError("No current data from the zKillboard feed"));
    }
    const sinceMs = since.getTime();
    return Promise.resolve(
      [...this.kills.values()].filter((k) => k.occurredAt.getTime() >= sinceMs),
    );
  }

  historySince(): Date | null {
    const nowMs = this.now().getTime();
    if (this.oldestMs === null || nowMs - this.lastAnswerMs > STALE_AFTER_MS) return null;
    return new Date(Math.max(this.oldestMs, nowMs - FEED_RETENTION_MS));
  }

  private async run(): Promise<void> {
    while (this.running) {
      let wait: number;
      try {
        wait = await this.step();
        this.failures = 0;
      } catch (error) {
        wait = this.backoff(error);
        console.warn(
          `zKillboard feed: ${error instanceof Error ? error.message : String(error)}; ` +
            `next try in ${String(Math.round(wait / 1000))} s`,
        );
      }
      await this.sleep(wait);
    }
  }

  private backoff(error: unknown): number {
    if (error instanceof FeedRefusedError) return error.waitMs;
    this.failures += 1;
    return Math.min(FEED_TIP_WAIT_MS * 2 ** (this.failures - 1), MAX_BACKOFF_MS);
  }

  /** Reads the next file, new or old, and returns how long to wait before the next step. */
  async step(): Promise<number> {
    const nowMs = this.now().getTime();
    // After a long break (an outage, a sleeping PC) start over rather than read hours of old files.
    if (this.next !== null && this.lastAnswerMs < nowMs - FEED_RETENTION_MS) this.reset();

    if (this.next === null) {
      this.next = await this.readSequence();
      this.older = this.next - 1;
      this.lastAnswerMs = nowMs;
      return FEED_REQUEST_GAP_MS;
    }

    // While waiting for the next new killmail, fill in the history.
    if (this.older !== null && nowMs < this.tipRetryAtMs) {
      await this.readOlder(this.older);
      return FEED_REQUEST_GAP_MS;
    }

    const file = await this.readFile(this.next);
    if (file !== "missing") {
      this.next += 1;
      this.misses = 0;
      return FEED_REQUEST_GAP_MS;
    }
    this.tipRetryAtMs = nowMs + FEED_TIP_WAIT_MS;
    this.misses += 1;
    if (this.misses >= MISSES_BEFORE_CHECK) {
      this.misses = 0;
      // The feed has moved past a number that has no file: jump over it.
      const head = await this.readSequence();
      if (head > this.next) this.next = head;
    }
    return this.older === null ? FEED_TIP_WAIT_MS : FEED_REQUEST_GAP_MS;
  }

  private async readOlder(sequence: number): Promise<void> {
    const file = await this.readFile(sequence);
    const done =
      file === "missing" ||
      (file !== "unreadable" && file.uploadedMs < this.now().getTime() - FEED_RETENTION_MS) ||
      this.kills.size >= MAX_KILLS;
    this.older = done ? null : sequence - 1;
  }

  private reset(): void {
    this.kills.clear();
    this.next = null;
    this.older = null;
    this.oldestMs = null;
    this.misses = 0;
    this.tipRetryAtMs = 0;
  }

  private async readSequence(): Promise<number> {
    const response = await this.get(`${R2Z2_URL}sequence.json`);
    if (response === null) throw new ZkillboardError("zKillboard has no sequence.json", 404);
    return sequenceSchema.parse(JSON.parse(response)).sequence;
  }

  /** Reads one file and keeps its killmail. */
  private async readFile(
    sequence: number,
  ): Promise<{ uploadedMs: number } | "missing" | "unreadable"> {
    const text = await this.get(`${R2Z2_URL}${String(sequence)}.json`);
    if (text === null) {
      this.lastAnswerMs = this.now().getTime();
      return "missing";
    }
    const file = fileSchema.safeParse(JSON.parse(text));
    const entry = file.success
      ? zkbKillEntrySchema.safeParse({
          ...file.data.esi,
          killmail_id: file.data.killmail_id,
          zkb: file.data.zkb,
        })
      : null;
    if (!file.success || !entry?.success) return this.skip(sequence);
    const { solar_system_id: systemId, killmail_time: time } = entry.data;
    if (systemId === undefined || time === undefined) return this.skip(sequence);

    const nowMs = this.now().getTime();
    const uploadedMs = file.data.uploaded_at * 1000;
    this.lastAnswerMs = nowMs;
    this.oldestMs = Math.min(this.oldestMs ?? uploadedMs, uploadedMs);
    this.keep(toKillmail(entry.data, systemId, new Date(nowMs)), nowMs);
    return { uploadedMs };
  }

  private skip(sequence: number): "unreadable" {
    console.warn(`zKillboard feed: cannot read file ${String(sequence)}, skipped`);
    return "unreadable";
  }

  /** Keeps a killmail (a republished one replaces itself) and drops those that grew too old. */
  private keep(kill: Killmail, nowMs: number): void {
    const cutoff = nowMs - FEED_RETENTION_MS;
    if (kill.occurredAt.getTime() < cutoff) return;
    this.kills.set(kill.id, kill);
    // The Map is roughly in order of arrival, so looking at its first entries is enough.
    for (const [id, old] of this.kills) {
      if (this.kills.size <= MAX_KILLS && old.occurredAt.getTime() >= cutoff) break;
      this.kills.delete(id);
    }
  }

  /** The body, or null for a 404. */
  private async get(url: string): Promise<string | null> {
    const response = await this.fetchFn(url, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": ZKILLBOARD_USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    if (response.status === 404) return null;
    if (response.status === 403 || response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      throw new FeedRefusedError(
        `zKillboard answered ${String(response.status)} at ${url}`,
        seconds > 0 ? seconds * 1000 : BANNED_WAIT_MS,
      );
    }
    if (!response.ok) {
      throw new ZkillboardError(
        `zKillboard answered ${String(response.status)} at ${url}`,
        response.status,
      );
    }
    return text;
  }
}

/** zKillboard told us to stay away. */
class FeedRefusedError extends Error {
  override readonly name = "FeedRefusedError";

  constructor(
    message: string,
    readonly waitMs: number,
  ) {
    super(message);
  }
}

export const ZKILLBOARD_FEED_TOKEN = createToken<ZkillboardFeedClient>("activity.ZkillboardFeed");
