import { createKillmail, type KillmailInput } from "@yomawari/domain/activity/killmail.entity";
import type {
  FeedKill,
  FeedPosition,
  FeedState,
} from "../../application/activity/killmail-feed.port";
import { toKillmail, zkbKillEntrySchema } from "./zkillboard.client";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Per user, not per clone: zKillboard's limits are per IP address, so every server on this PC has
 * to see the same block, and only one of them may read the feed.
 */
export const R2Z2_STATE_PATH = join(homedir(), ".yomawari", "r2z2-feed.sqlite");

/** A killmail as it was saved, and when zKillboard published it. */
export interface SavedKill {
  readonly publishedMs: number;
  readonly body: string;
}

/**
 * What the feed reader keeps over a restart: the block, what it asked for lately, its position and
 * the killmails. One process at a time: two would overwrite each other's position and history.
 * `:memory:` keeps nothing on disk.
 */
export class R2z2StateRepository implements FeedState {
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
      CREATE TABLE IF NOT EXISTS published_kill
        (id INTEGER PRIMARY KEY, published INTEGER NOT NULL, body TEXT NOT NULL);
    `);
    this.moveOldKills();
  }

  /**
   * Older versions kept kills by when they happened, in `kill`. Moved over, so that the saved
   * position keeps its history; that time is never later than the publish time.
   */
  private moveOldKills(): void {
    const old = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'kill'").get();
    if (old === undefined) return;
    this.db.exec(`
      BEGIN;
      INSERT OR IGNORE INTO published_kill SELECT id, occurred, body FROM kill;
      DROP TABLE kill;
      COMMIT;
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

  recentKills(cutoffMs: number): FeedKill[] {
    return this.killsSince(cutoffMs).map(({ body, publishedMs }) => {
      const data: unknown = JSON.parse(body);
      if (typeof data === "object" && data !== null && "kill" in data) {
        const saved = data as {
          kill: Omit<KillmailInput, "occurredAt"> & { occurredAt: string };
          sequence?: number;
        };
        return {
          kill: createKillmail({ ...saved.kill, occurredAt: new Date(saved.kill.occurredAt) }),
          publishedMs,
          ...(saved.sequence === undefined ? {} : { sequence: saved.sequence }),
        };
      }
      // Earlier versions stored zKillboard's entry instead of the translated kill.
      const entry = zkbKillEntrySchema
        .required({ solar_system_id: true, killmail_time: true })
        .parse(data);
      return {
        kill: toKillmail(entry, entry.solar_system_id, new Date(entry.killmail_time)),
        publishedMs,
      };
    });
  }

  commit(position: FeedPosition, clear: boolean, added: FeedKill | null, cutoffMs: number): void {
    this.db.exec("BEGIN");
    try {
      if (clear) this.clearKills();
      if (added !== null) {
        this.keepKill(
          added.kill.id,
          added.publishedMs,
          JSON.stringify({ kill: added.kill, sequence: added.sequence }),
        );
        this.dropKillsBefore(cutoffMs);
      }
      this.savePosition(position);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  keepKill(id: number, publishedMs: number, body: string): void {
    this.db
      .prepare("INSERT OR REPLACE INTO published_kill (id, published, body) VALUES (?, ?, ?)")
      .run(id, publishedMs, body);
  }

  /** Drops the killmails published before `cutoffMs` and returns the rest, oldest first. */
  killsSince(cutoffMs: number): SavedKill[] {
    this.dropKillsBefore(cutoffMs);
    const rows = this.db
      .prepare("SELECT published, body FROM published_kill ORDER BY published")
      .all();
    return rows.map((row) => ({
      publishedMs: Number(row["published"]),
      body: String(row["body"]),
    }));
  }

  dropKillsBefore(cutoffMs: number): void {
    this.db.prepare("DELETE FROM published_kill WHERE published < ?").run(cutoffMs);
  }

  clearKills(): void {
    this.db.exec("DELETE FROM published_kill");
  }

  private read(name: string): string | null {
    const row = this.db.prepare("SELECT value FROM value WHERE name = ?").get(name);
    return row === undefined ? null : String(row["value"]);
  }

  private write(name: string, value: string): void {
    this.db.prepare("INSERT OR REPLACE INTO value (name, value) VALUES (?, ?)").run(name, value);
  }
}
