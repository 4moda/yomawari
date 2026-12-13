import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Per user, not per clone: zKillboard's limits are per IP address, so every server on this PC has
 * to see the same block, and only one of them may read the feed.
 */
export const R2Z2_STATE_PATH = join(homedir(), ".yomawari", "r2z2-feed.sqlite");

/** Where the reading of the feed stands (the fields of `ZkillboardFeedClient`). */
export interface FeedPosition {
  readonly next: number | null;
  readonly older: number | null;
  readonly olderGaps: number;
  readonly head: number;
  readonly oldestMs: number | null;
  readonly lastAnswerMs: number;
  readonly lastAskMs: number;
  readonly catchingUp: boolean;
  readonly tipRetryAtMs: number;
  readonly misses: number;
  readonly skipped: number;
}

/**
 * What the feed reader keeps over a restart: the block, what it asked for lately, its position and
 * the killmails. One process at a time: two would overwrite each other's position and history.
 * `:memory:` keeps nothing on disk.
 */
export class R2z2StateRepository {
  private readonly db: DatabaseSync;
  private readonly lock: DatabaseSync | null = null;

  /** Throws when the file cannot be used, also when another process has it open. */
  constructor(path: string, lockWaitMs = 5000) {
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
      // SQLite's own file lock, held as long as this is open: the system releases it when the
      // process ends, however it ends. The wait lets a restarting server's old process go.
      this.lock = new DatabaseSync(`${path}.lock`, { timeout: lockWaitMs });
      try {
        this.lock.exec("BEGIN EXCLUSIVE");
      } catch (error) {
        this.lock.close();
        throw error;
      }
    }
    this.db = new DatabaseSync(path);
    try {
      this.createTables();
    } catch (error) {
      this.close();
      throw error;
    }
  }

  private createTables(): void {
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS value (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS miss (at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kill
        (id INTEGER PRIMARY KEY, occurred INTEGER NOT NULL, body TEXT NOT NULL);
    `);
  }

  /** Releases the file and its lock. */
  close(): void {
    this.db.close();
    this.lock?.close();
  }

  /** No request before this time (ms); 0 without a block. */
  blockedUntilMs(): number {
    return Number(this.read("blockedUntil") ?? 0);
  }

  /** A block is only ever extended. */
  block(untilMs: number): void {
    this.write("blockedUntil", String(Math.max(untilMs, this.blockedUntilMs())));
  }

  /** When `sequence.json` was last asked for (ms); 0 when never. */
  sequenceAskedMs(): number {
    return Number(this.read("sequenceAsked") ?? 0);
  }

  markSequenceAsked(atMs: number): void {
    this.write("sequenceAsked", String(atMs));
  }

  /** Records a 404, and forgets those from before `keepSinceMs`. */
  addMiss(atMs: number, keepSinceMs: number): void {
    this.db.prepare("DELETE FROM miss WHERE at <= ?").run(keepSinceMs);
    this.db.prepare("INSERT INTO miss (at) VALUES (?)").run(atMs);
  }

  /** The times of the 404s after `sinceMs`, oldest first. */
  missesSince(sinceMs: number): number[] {
    const rows = this.db.prepare("SELECT at FROM miss WHERE at > ? ORDER BY at").all(sinceMs);
    return rows.map((row) => Number(row["at"]));
  }

  position(): FeedPosition | null {
    const text = this.read("position");
    return text === null ? null : (JSON.parse(text) as FeedPosition);
  }

  savePosition(position: FeedPosition): void {
    this.write("position", JSON.stringify(position));
  }

  keepKill(id: number, occurredMs: number, body: string): void {
    this.db
      .prepare("INSERT OR REPLACE INTO kill (id, occurred, body) VALUES (?, ?, ?)")
      .run(id, occurredMs, body);
  }

  /** Drops the killmails older than `cutoffMs` and returns the rest, oldest first. */
  killsSince(cutoffMs: number): string[] {
    this.dropKillsBefore(cutoffMs);
    const rows = this.db.prepare("SELECT body FROM kill ORDER BY occurred").all();
    return rows.map((row) => String(row["body"]));
  }

  dropKillsBefore(cutoffMs: number): void {
    this.db.prepare("DELETE FROM kill WHERE occurred < ?").run(cutoffMs);
  }

  clearKills(): void {
    this.db.exec("DELETE FROM kill");
  }

  private read(name: string): string | null {
    const row = this.db.prepare("SELECT value FROM value WHERE name = ?").get(name);
    return row === undefined ? null : String(row["value"]);
  }

  private write(name: string, value: string): void {
    this.db.prepare("INSERT OR REPLACE INTO value (name, value) VALUES (?, ?)").run(name, value);
  }
}
