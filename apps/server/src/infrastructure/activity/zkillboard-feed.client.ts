import { z } from "zod";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { KillmailSource } from "../../application/activity/killmail-source.port";
import type { Killmail } from "@yomawari/domain/activity/killmail.entity";
import { R2z2StateRepository } from "./r2z2-state.repository";
import {
  toKillmail,
  ZKILLBOARD_USER_AGENT,
  zkbKillEntrySchema,
  ZkillboardError,
} from "./zkillboard.client";

/**
 * zKillboard's live feed, R2Z2 (ADR 0014): numbered files, one killmail each. `sequence.json`
 * gives a recent number; `<number>.json` answers 404 until that killmail exists.
 * Rules: https://zkillboard.com/api/docs/ (more than 50 404s, or more than 10 requests for
 * `sequence.json`, in a minute block the IP address for an hour). Stay far below both.
 */
export const R2Z2_URL = "https://r2z2.zkillboard.com/ephemeral/";

const MINUTE_MS = 60 * 1000;
/**
 * History kept, counted from when a kill was published, as `historySince` is: a kill posted late
 * stays as long as any other. Gang detection looks back 2 hours, activity 1 hour.
 */
export const FEED_RETENTION_MS = 2 * 60 * MINUTE_MS;
/** Between requests: 2 a second. R2Z2 allows one IP address 15. */
export const FEED_REQUEST_GAP_MS = 500;
/**
 * Before asking again for a file that was not there; R2Z2 asks for at least 6 seconds. At most 5
 * 404s a minute, well below the 11 that R2Z2 names.
 */
export const FEED_TIP_WAIT_MS = 12_000;
/** The wait doubles while the same file stays missing, up to this. */
const MAX_TIP_WAIT_MS = MINUTE_MS;
/** The most 404s in any minute, also over restarts: nothing is asked beyond. */
export const FEED_MISSES_PER_MINUTE = 6;
/** `sequence.json` is asked for at most this often. */
export const FEED_SEQUENCE_GAP_MS = 5 * MINUTE_MS;
/**
 * `sequence.json` lags behind the newest file by about 50. Further behind than this means the
 * numbering has restarted: start over.
 */
const SEQUENCE_SLACK = 100;
/** This many missing numbers in a row below the head: start over at the head, not one by one. */
const SKIP_LIMIT = 10;
/** The backfill ends after this many old files in a row that are missing or unreadable. */
const BACKFILL_GAP_LIMIT = 5;
/** A file that answers with a server error this many times is skipped. */
const MAX_SERVER_ERRORS = 5;
/** Without a good answer for this long, the history no longer counts as current. */
const STALE_AFTER_MS = 10 * MINUTE_MS;
/**
 * Without any answer for this long (an outage, a sleeping PC, a block), the kills published
 * meanwhile still have to be read. The reader asks at least once a minute.
 */
const BREAK_MS = 3 * MINUTE_MS;
/** After a break, a file published this recently means the reading has caught up. */
const CAUGHT_UP_MS = 2 * MINUTE_MS;
const MAX_BACKOFF_MS = 5 * MINUTE_MS;
/** R2Z2 blocks for an hour and sends no `Retry-After`; never wait less. */
const BLOCKED_WAIT_MS = 60 * MINUTE_MS;
const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;
/** The longest single sleep, so that a sleeping PC does not stretch a long wait. */
const MAX_SLEEP_MS = MINUTE_MS;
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

/** A killmail as it is saved: zKillboard's entry, checked again when it is read back. */
const savedKillSchema = zkbKillEntrySchema.required({ solar_system_id: true, killmail_time: true });

/**
 * Follows the feed in the background and answers `KillmailSource` from memory. Without a saved
 * position it begins at the newest killmail, then fills the last 2 hours backwards while it keeps
 * up with new ones; with one it goes on where it stopped. Nothing is requested until `start()` is
 * called.
 */
@injectable()
export class ZkillboardFeedClient implements KillmailSource {
  private readonly kills = new Map<number, { kill: Killmail; publishedMs: number }>();
  /** The next new file to read; null until `sequence.json` has been read. */
  private next: number | null = null;
  /** The next old file to read; null when the history is filled. */
  private older: number | null = null;
  /** Old files in a row without a killmail. */
  private olderGaps = 0;
  /** The last number `sequence.json` gave. */
  private head = 0;
  /** Publish time of the oldest file read: how far back the history reaches. */
  private oldestMs: number | null = null;
  /** When a file or a fresh `sequence.json` was last read: the history is current as of then. */
  private lastAnswerMs = 0;
  /** When R2Z2 last answered at all, a 404 included. */
  private lastAskMs = 0;
  /** The block as this process saw it: it holds also when it cannot be saved. */
  private blockedMs = 0;
  /** True after a break, until the new files read are recent again. */
  private catchingUp = false;
  private tipRetryAtMs = 0;
  /** 404s since the last new file. */
  private misses = 0;
  /** Numbers stepped over since the last new file. */
  private skipped = 0;
  private readonly serverErrors = new Map<number, number>();
  private failures = 0;
  private running = false;

  /** The arguments can be replaced in specs so no request reaches zKillboard. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
    private state: R2z2StateRepository = new R2z2StateRepository(":memory:"),
  ) {
    this.restore();
  }

  /**
   * `openState` opens what a run before this one saved, where this one saves too. When that fails
   * the feed stays off: without it, a block or another reader would go unnoticed.
   */
  start(openState?: () => R2z2StateRepository): void {
    if (this.running) return;
    if (openState !== undefined) {
      try {
        this.state = openState();
        this.restore();
      } catch (error) {
        console.error(
          `zKillboard feed: off, cannot use its state file: ${messageOf(error)}. ` +
            `"locked": another server on this PC is reading the feed. A damaged file can be ` +
            "deleted (that also forgets a block).",
        );
        return;
      }
    }
    const blocked = this.blockedUntil();
    if (blocked !== null) {
      console.warn(
        `zKillboard feed: blocked by zKillboard, no request before ${blocked.toISOString()}`,
      );
    }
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
      [...this.kills.values()]
        .map(({ kill }) => kill)
        .filter((kill) => kill.occurredAt.getTime() >= sinceMs),
    );
  }

  blockedUntil(): Date | null {
    let until = this.blockedMs;
    try {
      until = Math.max(until, this.state.blockedUntilMs());
    } catch (error) {
      console.warn(`zKillboard feed: cannot read the state: ${messageOf(error)}`);
    }
    return until > this.now().getTime() ? new Date(until) : null;
  }

  historySince(): Date | null {
    const nowMs = this.now().getTime();
    if (this.oldestMs === null || nowMs - this.lastAnswerMs > STALE_AFTER_MS) return null;
    // While the kills of a break are still being read, the history does not reach back from now.
    if (this.catchingUp || this.hadBreak(nowMs)) return new Date(nowMs);
    return new Date(Math.max(this.oldestMs, nowMs - FEED_RETENTION_MS));
  }

  private hadBreak(nowMs: number): boolean {
    return nowMs - this.lastAskMs > BREAK_MS;
  }

  private async run(): Promise<void> {
    while (this.running) {
      let wait: number;
      try {
        wait = await this.step();
        this.failures = 0;
      } catch (error) {
        wait = this.backoff();
        console.warn(
          `zKillboard feed: ${messageOf(error)}; ` +
            `next try in ${String(Math.round(wait / 1000))} s`,
        );
      }
      await this.sleep(wait);
    }
  }

  private backoff(): number {
    const blocked = this.blockedUntil();
    if (blocked !== null) return Math.min(blocked.getTime() - this.now().getTime(), MAX_SLEEP_MS);
    this.failures += 1;
    return Math.min(FEED_TIP_WAIT_MS * 2 ** (this.failures - 1), MAX_BACKOFF_MS);
  }

  /** How long nothing may be asked for: a block, or too many 404s in the last minute. */
  private holdBack(nowMs: number): number {
    const blocked = this.blockedUntil();
    if (blocked !== null) return Math.min(blocked.getTime() - nowMs, MAX_SLEEP_MS);
    const misses = this.state.missesSince(nowMs - MINUTE_MS);
    const oldest = misses[misses.length - FEED_MISSES_PER_MINUTE];
    return oldest === undefined ? 0 : oldest + MINUTE_MS - nowMs;
  }

  private block(untilMs: number): void {
    this.blockedMs = Math.max(this.blockedMs, untilMs);
    try {
      this.state.block(untilMs);
    } catch (error) {
      console.warn(
        `zKillboard feed: cannot save the block until ${new Date(untilMs).toISOString()}, ` +
          `a restart would ask again: ${messageOf(error)}`,
      );
    }
  }

  /** Reads the next file, new or old, and returns how long to wait before the next step. */
  async step(): Promise<number> {
    const held = this.holdBack(this.now().getTime());
    if (held > 0) return held;
    try {
      return await this.advance();
    } finally {
      this.save();
    }
  }

  private async advance(): Promise<number> {
    const nowMs = this.now().getTime();
    // After a long break (an outage, a sleeping PC) start over rather than read hours of old files.
    if (this.next !== null && this.lastAnswerMs < nowMs - FEED_RETENTION_MS) this.reset();

    if (this.next === null) {
      const due = this.state.sequenceAskedMs() + FEED_SEQUENCE_GAP_MS - nowMs;
      if (due > 0) return Math.min(due, MAX_SLEEP_MS);
      this.startAt(await this.readSequence());
      return FEED_REQUEST_GAP_MS;
    }

    if (this.hadBreak(nowMs)) this.catchingUp = true;

    // While waiting for the next new killmail, fill in the history.
    if (nowMs < this.tipRetryAtMs) {
      if (this.older === null) return this.untilTipRetry();
      const filled = await this.readOlder(this.older);
      return filled ? this.untilTipRetry() : FEED_REQUEST_GAP_MS;
    }

    const file = await this.readFile(this.next);
    if (file === "missing") return this.afterMissing(this.next);
    if (typeof file === "object" && nowMs - file.uploadedMs < CAUGHT_UP_MS) this.catchingUp = false;
    this.next += 1;
    this.misses = 0;
    this.skipped = 0;
    // Slow down on unreadable files: an error page could answer for any number, forever.
    return file === "unreadable" ? FEED_TIP_WAIT_MS : FEED_REQUEST_GAP_MS;
  }

  /** The next file is not there: not yet, or never. */
  private async afterMissing(next: number): Promise<number> {
    this.misses += 1;
    const wait = Math.min(FEED_TIP_WAIT_MS * 2 ** (this.misses - 1), MAX_TIP_WAIT_MS);
    this.tipRetryAtMs = this.now().getTime() + wait;
    const askedAgo = this.now().getTime() - this.state.sequenceAskedMs();
    if (next >= this.head && askedAgo >= FEED_SEQUENCE_GAP_MS) {
      const head = await this.readSequence();
      if (head < next - SEQUENCE_SLACK) {
        this.startAt(head);
        return FEED_REQUEST_GAP_MS;
      }
      this.head = head;
      // The feed answers and is about where we are: it is only quiet.
      if (head <= next) {
        this.lastAnswerMs = this.now().getTime();
        this.catchingUp = false;
      }
    }
    if (next < this.head) {
      // Later files exist, so this number never will: try the one after it, no faster than the tip.
      this.skipped += 1;
      if (this.skipped >= SKIP_LIMIT) {
        this.startAt(this.head);
        return FEED_REQUEST_GAP_MS;
      }
      this.next = next + 1;
      this.misses = 0;
      this.tipRetryAtMs = this.now().getTime() + FEED_TIP_WAIT_MS;
    }
    return this.older === null ? this.untilTipRetry() : FEED_REQUEST_GAP_MS;
  }

  private untilTipRetry(): number {
    return Math.max(this.tipRetryAtMs - this.now().getTime(), FEED_REQUEST_GAP_MS);
  }

  /** Reads one old file; true when that filled the history. */
  private async readOlder(sequence: number): Promise<boolean> {
    const file = await this.readFile(sequence);
    const found = typeof file === "object";
    this.olderGaps = found ? 0 : this.olderGaps + 1;
    const done =
      this.olderGaps >= BACKFILL_GAP_LIMIT ||
      (found && file.uploadedMs < this.now().getTime() - FEED_RETENTION_MS) ||
      this.kills.size >= MAX_KILLS;
    this.older = done ? null : sequence - 1;
    return done;
  }

  /** Forgets the position and the history. */
  private reset(): void {
    this.kills.clear();
    this.state.clearKills();
    this.serverErrors.clear();
    this.next = null;
    this.older = null;
    this.oldestMs = null;
    this.catchingUp = false;
    this.olderGaps = 0;
    this.misses = 0;
    this.skipped = 0;
    this.tipRetryAtMs = 0;
  }

  /** Begins anew at a number that `sequence.json` gave. */
  private startAt(head: number): void {
    this.reset();
    this.head = head;
    this.next = head;
    this.older = head - 1;
    this.lastAnswerMs = this.now().getTime();
  }

  private save(): void {
    this.state.savePosition({
      next: this.next,
      older: this.older,
      olderGaps: this.olderGaps,
      head: this.head,
      oldestMs: this.oldestMs,
      lastAnswerMs: this.lastAnswerMs,
      lastAskMs: this.lastAskMs,
      catchingUp: this.catchingUp,
      tipRetryAtMs: this.tipRetryAtMs,
      misses: this.misses,
      skipped: this.skipped,
    });
  }

  private restore(): void {
    const saved = this.state.position();
    if (saved === null) return;
    // Read everything before changing anything: a damaged file must not leave half a history.
    const nowMs = this.now().getTime();
    const kills = this.state.killsSince(nowMs - FEED_RETENTION_MS).map(({ publishedMs, body }) => {
      const entry = savedKillSchema.parse(JSON.parse(body));
      return { kill: toKillmail(entry, entry.solar_system_id, new Date(nowMs)), publishedMs };
    });
    this.next = saved.next;
    this.older = saved.older;
    this.olderGaps = saved.olderGaps;
    this.head = saved.head;
    this.oldestMs = saved.oldestMs;
    this.lastAnswerMs = saved.lastAnswerMs;
    this.lastAskMs = saved.lastAskMs;
    this.catchingUp = saved.catchingUp;
    this.tipRetryAtMs = saved.tipRetryAtMs;
    this.misses = saved.misses;
    this.skipped = saved.skipped;
    this.kills.clear();
    for (const saved of kills) this.kills.set(saved.kill.id, saved);
  }

  private async readSequence(): Promise<number> {
    this.state.markSequenceAsked(this.now().getTime());
    const response = await this.get(`${R2Z2_URL}sequence.json`);
    if (response === null) throw new ZkillboardError("zKillboard has no sequence.json", 404);
    return sequenceSchema.parse(JSON.parse(response)).sequence;
  }

  /** Reads one file and keeps its killmail. */
  private async readFile(
    sequence: number,
  ): Promise<{ uploadedMs: number } | "missing" | "unreadable"> {
    let text: string | null;
    try {
      text = await this.get(`${R2Z2_URL}${String(sequence)}.json`);
    } catch (error) {
      if (!(error instanceof ZkillboardError) || (error.status ?? 0) < 500) throw error;
      const errors = (this.serverErrors.get(sequence) ?? 0) + 1;
      this.serverErrors.set(sequence, errors);
      if (errors < MAX_SERVER_ERRORS) throw error;
      this.serverErrors.delete(sequence);
      return this.skip(sequence);
    }
    this.serverErrors.delete(sequence);
    if (text === null) return "missing";
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return this.skip(sequence);
    }
    const file = fileSchema.safeParse(body);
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
    const kill = toKillmail(entry.data, systemId, new Date(nowMs));
    this.keep(kill, JSON.stringify(entry.data), uploadedMs, nowMs);
    return { uploadedMs };
  }

  private skip(sequence: number): "unreadable" {
    console.warn(`zKillboard feed: cannot read file ${String(sequence)}, skipped`);
    return "unreadable";
  }

  /** Keeps a killmail (a republished one replaces itself) and drops those that grew too old. */
  private keep(kill: Killmail, body: string, uploadedMs: number, nowMs: number): void {
    const cutoff = nowMs - FEED_RETENTION_MS;
    // The backfill can read an earlier copy of a killmail after a later one.
    const publishedMs = Math.max(uploadedMs, this.kills.get(kill.id)?.publishedMs ?? 0);
    if (publishedMs < cutoff) return;
    this.kills.delete(kill.id);
    this.kills.set(kill.id, { kill, publishedMs });
    this.state.keepKill(kill.id, publishedMs, body);
    this.state.dropKillsBefore(cutoff);
    // The Map is roughly in order of arrival, so looking at its first entries is enough.
    for (const [id, old] of this.kills) {
      if (this.kills.size <= MAX_KILLS && old.publishedMs >= cutoff) break;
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
    const nowMs = this.now().getTime();
    if (response.status === 403 || response.status === 429) {
      const seconds = Math.min(
        Number(response.headers.get("retry-after")) || 0,
        MAX_RETRY_AFTER_SECONDS,
      );
      const until = nowMs + Math.max(seconds * 1000, BLOCKED_WAIT_MS);
      this.block(until);
      throw new ZkillboardError(
        `zKillboard blocked the live feed (${String(response.status)} at ${url}: ` +
          `${text.slice(0, 200)}); no request before ${new Date(until).toISOString()}`,
        response.status,
      );
    }
    if (response.status === 404) {
      this.lastAskMs = nowMs;
      this.state.addMiss(nowMs, nowMs - MINUTE_MS);
      return null;
    }
    if (!response.ok) {
      throw new ZkillboardError(
        `zKillboard answered ${String(response.status)} at ${url}`,
        response.status,
      );
    }
    this.lastAskMs = nowMs;
    return text;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const ZKILLBOARD_FEED_TOKEN = createToken<ZkillboardFeedClient>("activity.ZkillboardFeed");
