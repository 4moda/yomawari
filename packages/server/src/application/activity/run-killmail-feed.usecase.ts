import { createKillmailObserved } from "@yomawari/shared/domain/activity/killmail-observed.event";
import type { Killmail } from "@yomawari/shared/domain/activity/killmail.entity";
import type { KillmailFiles, NamedKillmail } from "./killmail-files.port";
import type { PrepareKillmailFiles } from "./prepare-killmail-files.usecase";
import {
  hasSequence,
  trackKillmailCoverage,
  type FileRead,
} from "./track-killmail-coverage.usecase";
import { createToken } from "../../di/token";
import {
  FeedSourceError,
  type FeedEvents,
  type FeedFile,
  type FeedKill,
  type FeedPosition,
  type FeedSource,
  type FeedState,
} from "./killmail-feed.port";
import type { KillmailSource } from "./killmail-source.port";

export const FEED_AFTER_MISS_MS = 6_000;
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
export const FEED_BLOCKED_WAIT_MS = 60 * MINUTE_MS;
export const FEED_MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;
/** The longest single sleep, so that a sleeping PC does not stretch a long wait. */
const MAX_SLEEP_MS = MINUTE_MS;
/** A bound on memory, several times what 2 busy hours hold. */
const MAX_KILLS = 20_000;

export class RunKillmailFeed implements KillmailSource, KillmailFiles {
  private readonly kills = new Map<number, FeedKill>();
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
  private checkHead = false;
  private resetHistory = false;
  private added: FeedKill | null = null;
  private read: FileRead | null = null;
  private files: FeedPosition["files"];
  private seed: readonly (FeedKill & { readonly sequence: number })[] = [];
  private lastRequestMs = 0;
  private lastMissMs = 0;

  constructor(
    private readonly source: FeedSource,
    private readonly state: FeedState,
    private readonly events: FeedEvents,
    private readonly now: () => Date = () => new Date(),
    private readonly prepareFiles?: PrepareKillmailFiles,
  ) {
    this.restore();
  }

  latestKillmails(nowMs: number) {
    return this.state.latestKillmails(nowMs);
  }

  systemKillmails(systemId: number) {
    return this.state.systemKillmails(systemId);
  }

  /** Rejects while there is no current data, so that it does not look like "no kills". */
  fetchRecentKills(since: Date): Promise<readonly Killmail[]> {
    if (this.historySince() === null) {
      return Promise.reject(new Error("No current data from the zKillboard feed"));
    }
    const sinceMs = since.getTime();
    const cutoffMs = this.now().getTime() - FEED_RETENTION_MS;
    return Promise.resolve(
      [...this.kills.values()]
        .filter(
          ({ kill, publishedMs }) =>
            publishedMs >= cutoffMs && kill.occurredAt.getTime() >= sinceMs,
        )
        .map(({ kill }) => kill),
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

  /** Runs one step and returns the delay before the scheduler calls it again. */
  async run(): Promise<number> {
    try {
      const wait = await this.step();
      this.failures = 0;
      return wait;
    } catch (error) {
      const wait = this.backoff();
      console.warn(
        "zKillboard feed: " +
          messageOf(error) +
          "; next try in " +
          String(Math.round(wait / 1000)) +
          " s",
      );
      return wait;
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
    return Math.max(
      this.lastRequestMs + FEED_REQUEST_GAP_MS - nowMs,
      Math.max(misses.at(-1) ?? 0, this.lastMissMs) + FEED_AFTER_MISS_MS - nowMs,
      oldest === undefined ? 0 : oldest + MINUTE_MS - nowMs,
    );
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
    if (this.running) return FEED_REQUEST_GAP_MS;
    this.running = true;
    try {
      const held = this.holdBack(this.now().getTime());
      const previous = this.position();
      if (held > 0) {
        if (
          this.prepareFiles &&
          (this.seed.length > 0 || this.state.filesDue(this.now().getTime()))
        ) {
          await this.save(previous);
        }
        return held;
      }
      try {
        return await this.advance();
      } finally {
        await this.save(previous);
      }
    } finally {
      this.running = false;
      this.resetHistory = false;
      this.added = null;
      this.read = null;
    }
  }

  private async advance(): Promise<number> {
    const nowMs = this.now().getTime();
    // After a long break (an outage, a sleeping PC) start over rather than read hours of old files.
    if (this.next !== null && this.lastAnswerMs < nowMs - FEED_RETENTION_MS) this.reset();

    if (this.next === null) {
      const due = this.sequenceWait(nowMs);
      if (due > 0) return Math.min(due, MAX_SLEEP_MS);
      this.startAt(await this.readSequence());
      return FEED_REQUEST_GAP_MS;
    }

    if (this.hadBreak(nowMs)) this.catchingUp = true;

    const checkHead = this.checkHead;
    this.checkHead = false;
    // The last request time may have been saved before the position was committed.
    if (checkHead && this.sequenceWait(nowMs) <= 0) {
      const head = await this.readSequence();
      if (head < this.next - SEQUENCE_SLACK) {
        this.startAt(head);
        return FEED_REQUEST_GAP_MS;
      }
      this.head = head;
      if (head <= this.next) {
        this.lastAnswerMs = this.now().getTime();
        this.catchingUp = false;
      }
      return FEED_REQUEST_GAP_MS;
    }

    // While waiting for the next new killmail, fill in the history.
    if (nowMs < this.tipRetryAtMs) {
      if (this.older === null) return this.untilTipRetry();
      const filled = await this.readOlder(this.older);
      return filled ? this.untilTipRetry() : FEED_REQUEST_GAP_MS;
    }

    const file = await this.readFile(this.next);
    if (file === "missing") return this.afterMissing(this.next);
    if (typeof file === "object" && nowMs - file.publishedMs < CAUGHT_UP_MS)
      this.catchingUp = false;
    this.next += 1;
    this.misses = 0;
    this.skipped = 0;
    // Slow down on unreadable files: an error page could answer for any number, forever.
    return file === "unreadable" ? FEED_TIP_WAIT_MS : FEED_REQUEST_GAP_MS;
  }

  /** The next file is not there: not yet, or never. */
  private afterMissing(next: number): number {
    this.misses += 1;
    const wait = Math.min(FEED_TIP_WAIT_MS * 2 ** (this.misses - 1), MAX_TIP_WAIT_MS);
    this.tipRetryAtMs = this.now().getTime() + wait;
    if (next >= this.head && this.sequenceWait(this.now().getTime()) <= 0) {
      this.checkHead = true;
      return FEED_AFTER_MISS_MS;
    }
    if (next < this.head) {
      // Later files exist, so this number never will: try the one after it, no faster than the tip.
      this.skipped += 1;
      if (this.skipped >= SKIP_LIMIT) {
        this.startAt(this.head);
        return FEED_AFTER_MISS_MS;
      }
      this.next = next + 1;
      this.misses = 0;
      this.tipRetryAtMs = this.now().getTime() + FEED_TIP_WAIT_MS;
    }
    return this.older === null ? this.untilTipRetry() : FEED_AFTER_MISS_MS;
  }

  private untilTipRetry(): number {
    return Math.max(this.tipRetryAtMs - this.now().getTime(), FEED_REQUEST_GAP_MS);
  }

  /** Reads one old file; true when that filled the history. */
  private async readOlder(sequence: number): Promise<boolean> {
    const file = await this.readFile(sequence, true);
    const found = typeof file === "object";
    this.olderGaps = found ? 0 : this.olderGaps + 1;
    const done =
      this.olderGaps >= BACKFILL_GAP_LIMIT ||
      (found && file.publishedMs < this.now().getTime() - FEED_RETENTION_MS) ||
      this.kills.size >= MAX_KILLS;
    this.older = done ? null : sequence - 1;
    return done;
  }

  /** Forgets the position and the history. */
  private reset(): void {
    this.resetHistory = true;
    this.checkHead = false;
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

  private position(): FeedPosition {
    return {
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
      checkHead: this.checkHead,
      ...(this.files === undefined ? {} : { files: this.files }),
    };
  }

  private restore(): void {
    const saved = this.state.position();
    if (saved === null) return;
    // Read everything before changing anything: a damaged file must not leave half a history.
    const cutoff = this.now().getTime() - FEED_RETENTION_MS;
    // The first file write can import older envelopes even if they have expired for legacy reads.
    const importFiles = this.prepareFiles !== undefined && saved.files === undefined;
    const kills = this.state.recentKills(importFiles ? 0 : cutoff);
    this.restorePosition(saved);
    this.kills.clear();
    for (const saved of kills) this.kills.set(saved.kill.id, saved);
    this.seed = importFiles ? kills.filter(hasSequence) : [];
    this.pruneKills(cutoff);
  }

  private restorePosition(saved: FeedPosition): void {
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
    this.checkHead = saved.checkHead ?? false;
    this.files = saved.files;
  }

  private async save(previous: FeedPosition): Promise<void> {
    let nowMs: number;
    let cutoff: number;
    let added: FeedKill | null;
    let named: NamedKillmail | undefined;
    try {
      const read = this.read?.file;
      const entries = this.prepareFiles
        ? await this.prepareFiles.execute([
            ...this.seed,
            ...(typeof read === "object" && hasSequence(read) ? [read] : []),
          ])
        : undefined;
      // Enrichment can outlast the legacy retention window for a kill near the cutoff.
      nowMs = this.now().getTime();
      cutoff = nowMs - FEED_RETENTION_MS;
      added = this.added !== null && this.added.publishedMs >= cutoff ? this.added : null;
      if (entries !== undefined) {
        this.files = trackKillmailCoverage(
          previous.files,
          this.read,
          this.resetHistory && previous.files !== undefined ? previous.lastAnswerMs : null,
          this.seed,
          nowMs,
        );
        if (this.files !== undefined) {
          const caughtUp =
            this.next !== null &&
            !this.catchingUp &&
            !this.resetHistory &&
            this.files.forwardGapFromMs === null &&
            (this.files.latestForwardMs >= nowMs - CAUGHT_UP_MS ||
              (this.misses > 0 && this.next >= this.head) ||
              (previous.files?.caughtUpUntilMs ?? 0) >= nowMs);
          this.files = {
            ...this.files,
            caughtUpUntilMs: caughtUp
              ? Math.min(this.lastAskMs + BREAK_MS, this.lastAnswerMs + STALE_AFTER_MS)
              : 0,
          };
        }
        const current = typeof read === "object" && hasSequence(read) ? entries.at(-1) : undefined;
        named = this.state.commit(this.position(), this.resetHistory, added, cutoff, {
          nowMs,
          entries: current === undefined ? entries : entries.slice(0, -1),
          ...(current === undefined ? {} : { current }),
        });
        this.seed = [];
      } else {
        this.state.commit(this.position(), this.resetHistory, added, cutoff);
      }
    } catch (error) {
      this.restorePosition(previous);
      throw error;
    }
    const old = added === null ? undefined : this.kills.get(added.kill.id);
    if (this.resetHistory) this.kills.clear();
    if (added !== null) {
      this.kills.delete(added.kill.id);
      this.kills.set(added.kill.id, added);
      this.pruneKills(cutoff);
    }
    if (this.prepareFiles !== undefined) {
      if (named === undefined || typeof this.read?.file !== "object") return;
      const file = this.read.file;
      if (file.publishedMs < cutoff) return;
      const replay =
        this.read.backfill || this.catchingUp || nowMs - file.publishedMs >= CAUGHT_UP_MS;
      try {
        await this.events.publish(
          createKillmailObserved(file.kill, new Date(nowMs)),
          file,
          named,
          replay,
        );
      } catch (error) {
        console.warn("zKillboard feed: cannot publish a local event: " + messageOf(error));
      }
      return;
    }
    if (added !== null && (old === undefined || old.publishedMs < cutoff)) {
      try {
        const event = createKillmailObserved(added.kill, new Date(nowMs));
        await this.events.publish(event, added);
      } catch (error) {
        console.warn("zKillboard feed: cannot publish a local event: " + messageOf(error));
      }
    }
  }

  private pruneKills(cutoff: number): void {
    // Backfill inserts old publications after new ones.
    for (const [id, { publishedMs }] of this.kills) {
      if (publishedMs < cutoff) this.kills.delete(id);
    }
    for (const id of this.kills.keys()) {
      if (this.kills.size <= MAX_KILLS) break;
      this.kills.delete(id);
    }
  }

  private sequenceWait(nowMs: number): number {
    return this.state.sequenceAskedMs() + FEED_SEQUENCE_GAP_MS - nowMs;
  }

  private async readSequence(): Promise<number> {
    this.state.markSequenceAsked(this.now().getTime());
    const sequence = await this.ask(() => this.source.readSequence());
    this.lastAskMs = this.now().getTime();
    return sequence;
  }

  private async readFile(sequence: number, backfill = false): Promise<FeedFile> {
    let file: FeedFile;
    try {
      file = await this.ask(() => this.source.readFile(sequence));
      this.lastAskMs = this.now().getTime();
    } catch (error) {
      if (!(error instanceof FeedSourceError) || error.status < 500) throw error;
      const errors = (this.serverErrors.get(sequence) ?? 0) + 1;
      this.serverErrors.set(sequence, errors);
      if (errors < MAX_SERVER_ERRORS) throw error;
      file = "unreadable";
    }
    this.serverErrors.delete(sequence);
    this.read = {
      file,
      backfill,
      skipped: file === "unreadable" || (file === "missing" && (backfill || sequence < this.head)),
    };
    const nowMs = this.now().getTime();
    if (file === "missing") {
      this.recordMiss(nowMs);
    } else if (file === "unreadable") {
      console.warn("zKillboard feed: cannot read file " + String(sequence) + ", skipped");
    } else {
      this.lastAnswerMs = nowMs;
      this.oldestMs = Math.min(this.oldestMs ?? file.publishedMs, file.publishedMs);
      const old = this.kills.get(file.kill.id);
      const isNewer =
        old === undefined ||
        file.publishedMs > old.publishedMs ||
        (file.publishedMs === old.publishedMs && (file.sequence ?? 0) > (old.sequence ?? 0));
      if (isNewer) {
        this.added = file;
      }
    }
    return file;
  }

  private recordMiss(nowMs: number): void {
    this.lastMissMs = nowMs;
    this.state.addMiss(nowMs, nowMs - MINUTE_MS);
  }

  private async ask<T>(request: () => Promise<T>): Promise<T> {
    this.lastRequestMs = this.now().getTime();
    try {
      return await request();
    } catch (error) {
      if (error instanceof FeedSourceError) {
        const nowMs = this.now().getTime();
        if (error.status === 404) {
          this.lastAskMs = nowMs;
          this.recordMiss(nowMs);
        }
        if (error.status === 403 || error.status === 429) {
          const seconds = Math.min(error.retryAfterSeconds, FEED_MAX_RETRY_AFTER_SECONDS);
          this.block(nowMs + Math.max(seconds * 1000, FEED_BLOCKED_WAIT_MS));
        }
      }
      throw error;
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const RUN_KILLMAIL_FEED_TOKEN = createToken<RunKillmailFeed>("activity.RunKillmailFeed");
