import {
  createKillmail,
  type KillmailInput,
} from "@yomawari/shared/domain/activity/killmail.entity";
import type {
  FeedFileWrite,
  FeedKill,
  FeedPosition,
  FeedState,
} from "../../application/activity/killmail-feed.port";
import {
  HISTORY_INTERVAL_MS,
  HISTORY_KILLS,
  type LatestKillmails,
  type NamedKillmail,
  type SystemKillmails,
} from "../../application/activity/killmail-files.port";
import { hasSequence } from "../../application/activity/track-killmail-coverage.usecase";
import { toKillmail, zkbKillEntrySchema } from "./zkillboard.client";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";

const snapshotTables = {
  value: z.strictObject({ name: z.string(), value: z.string() }),
  miss: z.strictObject({ at: z.number().int().nonnegative() }),
  published_kill: z.strictObject({
    id: z.number().int().positive(),
    published: z.number().int().nonnegative(),
    body: z.string(),
  }),
  latest_kill: z.strictObject({
    id: z.number().int().positive(),
    sequence: z.number().int().nonnegative(),
    system: z.number().int().positive(),
    occurred: z.number().int(),
    added: z.number().int().nonnegative(),
    body: z.string(),
  }),
  history_kill: z.strictObject({
    id: z.number().int().positive(),
    sequence: z.number().int().nonnegative(),
    system: z.number().int().positive(),
    occurred: z.number().int(),
    body: z.string(),
  }),
  history_system: z.strictObject({
    system: z.number().int().positive(),
    written: z.number().int().nonnegative(),
  }),
};
const snapshotSchema = z.strictObject({
  v: z.literal(1),
  tables: z.strictObject(
    Object.fromEntries(
      Object.entries(snapshotTables).map(([name, schema]) => [
        name,
        z.array(schema).max(1_000_000),
      ]),
    ),
  ),
});
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;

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
      CREATE TABLE IF NOT EXISTS latest_kill (
        id INTEGER PRIMARY KEY, sequence INTEGER NOT NULL, system INTEGER NOT NULL,
        occurred INTEGER NOT NULL, added INTEGER NOT NULL, body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS history_kill (
        id INTEGER PRIMARY KEY, sequence INTEGER NOT NULL, system INTEGER NOT NULL,
        occurred INTEGER NOT NULL, body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS history_order ON history_kill(system, occurred DESC, id DESC);
      CREATE TABLE IF NOT EXISTS history_system (
        system INTEGER PRIMARY KEY, written INTEGER NOT NULL
      );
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

  /** Private cloud checkpoint only. No local path, credentials or lock state is included. */
  snapshot(): Uint8Array {
    const tables = Object.fromEntries(
      Object.keys(snapshotTables).map((name) => [
        name,
        this.db.prepare(`SELECT * FROM ${name}`).all(),
      ]),
    );
    const body = Buffer.from(JSON.stringify({ v: 1, tables }));
    if (body.byteLength > MAX_SNAPSHOT_BYTES)
      throw new Error("Feed checkpoint exceeds its bounded size.");
    return gzipSync(body);
  }

  /** Restores only into a fresh memory store, with fixed tables/columns and bound values. */
  restoreSnapshot(bytes: Uint8Array): void {
    const snapshot = snapshotSchema.parse(
      JSON.parse(gunzipSync(bytes, { maxOutputLength: MAX_SNAPSHOT_BYTES }).toString("utf8")),
    );
    if (
      Object.keys(snapshotTables).some((name) =>
        this.db.prepare(`SELECT 1 FROM ${name} LIMIT 1`).get(),
      )
    )
      throw new Error("Feed checkpoint requires an empty state.");
    this.db.exec("BEGIN");
    try {
      for (const [name, schema] of Object.entries(snapshotTables)) {
        const columns = Object.keys(schema.shape);
        const insert = this.db.prepare(
          `INSERT INTO ${name} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
        );
        for (const row of snapshot.tables[name] ?? []) {
          const values = row as Record<string, string | number>;
          insert.run(...columns.map((column) => values[column] ?? null));
        }
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Hourly history writes since the preceding step, including its exact timestamp. */
  historyWrittenSince(atMs: number): number[] {
    return this.db
      .prepare("SELECT system FROM history_system WHERE written >= ? ORDER BY system")
      .all(atMs)
      .map((row) => Number(row["system"]));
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
        const sequence = hasSequence(saved) ? { sequence: saved.sequence } : {};
        return {
          kill: createKillmail({
            ...saved.kill,
            ...sequence,
            occurredAt: new Date(saved.kill.occurredAt),
          }),
          publishedMs,
          ...sequence,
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

  commit(
    position: FeedPosition,
    clear: boolean,
    added: FeedKill | null,
    cutoffMs: number,
    files?: FeedFileWrite,
  ): NamedKillmail | undefined {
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
      const publication =
        position.files && files ? this.writeFiles(files, position.files.lastSequence) : undefined;
      this.db.exec("COMMIT");
      return publication;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  filesDue(nowMs: number): boolean {
    const last = this.read("historyWritten");
    return last !== null && nowMs >= Number(last) + HISTORY_INTERVAL_MS;
  }

  private writeFiles(
    { nowMs, entries, current }: FeedFileWrite,
    rawHighWater: number,
  ): NamedKillmail | undefined {
    // The former raw high-water bridges existing v1 readers. Thereafter only committed
    // publications advance this independent counter. The value and rows share the transaction.
    const previousCursor = this.read("lastCursor");
    let lastCursor = Number(previousCursor ?? rawHighWater);
    if (!Number.isSafeInteger(lastCursor) || lastCursor < 0) {
      throw new Error("Invalid local publication cursor");
    }
    const keep =
      entries.length === 0 && current === undefined
        ? undefined
        : this.db.prepare(`
      INSERT INTO latest_kill (id, sequence, system, occurred, added, body)
      SELECT id, sequence, system, occurred, added, body
      FROM (SELECT ? AS id, ? AS sequence, ? AS system, ? AS occurred, ? AS added, ? AS body) incoming
      WHERE NOT EXISTS (
        SELECT 1 FROM history_kill WHERE id = incoming.id AND NOT (${newerPublication("incoming", "history_kill")})
      )
      ON CONFLICT(id) DO UPDATE SET sequence = excluded.sequence, system = excluded.system,
        occurred = excluded.occurred, added = excluded.added, body = excluded.body
      WHERE ${newerPublication("excluded", "latest_kill")}
    `);
    const write = (entry: NamedKillmail): NamedKillmail | undefined => {
      if (keep === undefined) throw new Error("Missing publication statement");
      const cursor = lastCursor + 1;
      if (!Number.isSafeInteger(cursor)) throw new Error("Local publication cursor exhausted");
      const publication = { ...entry, killmail: { ...entry.killmail, cursor } };
      const { id, sequence, systemId, occurredAt } = entry.killmail;
      const { changes } = keep.run(
        id,
        sequence,
        systemId,
        Date.parse(occurredAt),
        nowMs,
        JSON.stringify(publication),
      );
      if (Number(changes) === 0) return undefined;
      lastCursor = cursor;
      return publication;
    };
    for (const entry of entries) write(entry);
    const publication = current === undefined ? undefined : write(current);
    if (this.filesDue(nowMs)) this.writeHistory(nowMs);
    else if (this.read("historyWritten") === null) this.write("historyWritten", String(nowMs));
    this.write("latestWritten", String(nowMs));
    if (previousCursor !== String(lastCursor)) this.write("lastCursor", String(lastCursor));
    return publication;
  }

  private writeHistory(nowMs: number): void {
    this.db
      .prepare(
        `
      INSERT INTO history_system (system, written)
      SELECT DISTINCT latest.system, ?
      FROM latest_kill latest LEFT JOIN history_kill history USING (id)
      WHERE history.id IS NULL OR (${newerPublication("latest", "history")})
      ON CONFLICT(system) DO UPDATE SET written = excluded.written
    `,
      )
      .run(nowMs);
    this.db.exec(`
      INSERT INTO history_kill (id, sequence, system, occurred, body)
      SELECT id, sequence, system, occurred, body FROM latest_kill WHERE true
      ON CONFLICT(id) DO UPDATE SET sequence = excluded.sequence, system = excluded.system,
        occurred = excluded.occurred, body = excluded.body
      WHERE ${newerPublication("excluded", "history_kill")}
    `);
    this.db
      .prepare(
        `
      DELETE FROM history_kill WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER (PARTITION BY system ORDER BY occurred DESC, id DESC) AS rank
          FROM history_kill WHERE system IN (SELECT system FROM history_system WHERE written = ?)
        ) WHERE rank > ?
      )
    `,
      )
      .run(nowMs, HISTORY_KILLS);
    this.db.prepare("DELETE FROM latest_kill WHERE added < ?").run(nowMs - HISTORY_INTERVAL_MS);
    this.write("historyWritten", String(nowMs));
  }

  latestKillmails(nowMs: number): LatestKillmails | null {
    const position = this.position();
    if (position?.files === undefined) return null;
    const files = position.files;
    const written = this.read("latestWritten");
    if (written === null) return null;
    const blockedUntil = this.blockedUntilMs();
    const caughtUp = files.caughtUpUntilMs >= nowMs && blockedUntil <= nowMs;
    const lastCursor = this.read("lastCursor");
    const rows = this.db
      .prepare("SELECT added, body FROM latest_kill ORDER BY sequence DESC, id DESC")
      .all();
    const entries = rows.map(({ added, body }) => ({
      ...parseNamedKillmail(body),
      addedAt: iso(Number(added)),
    }));
    return {
      v: 1,
      generatedAt: iso(Number(written)),
      lastSequence: files.lastSequence,
      ...(lastCursor === null ? {} : { lastCursor: Number(lastCursor) }),
      coverage: {
        collectingSince: iso(files.collectingSinceMs),
        since: iso(caughtUp ? files.sinceMs : Math.max(files.sinceMs, position.lastAnswerMs)),
        updatedAt: iso(position.lastAnswerMs),
        caughtUp,
        blockedUntil: blockedUntil > nowMs ? iso(blockedUntil) : null,
        gaps: files.gaps.map(({ fromMs, toMs }) => ({ from: iso(fromMs), to: iso(toMs) })),
      },
      ...mergeNames(entries),
      killmails: entries.map(({ killmail, addedAt }) => ({ ...killmail, addedAt })),
    };
  }

  systemKillmails(systemId: number): SystemKillmails | null {
    const written = this.db
      .prepare("SELECT written FROM history_system WHERE system = ?")
      .get(systemId);
    if (written === undefined) return null;
    const entries = this.db
      .prepare(
        `
      SELECT body FROM history_kill WHERE system = ? ORDER BY occurred DESC, id DESC
    `,
      )
      .all(systemId)
      .map(({ body }) => parseNamedKillmail(body));
    return {
      v: 1,
      systemId,
      updatedAt: iso(Number(written["written"])),
      ...mergeNames(entries),
      killmails: entries.map(({ killmail }) => killmail),
    };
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

/** Compare the canonical UTC publish time first; use the legacy raw number only for a tie. */
function newerPublication(incoming: string, stored: string): string {
  const time = (row: string) => `json_extract(${row}.body, '$.killmail.publishedAt')`;
  return `(${time(incoming)} > ${time(stored)} OR
    (${time(incoming)} = ${time(stored)} AND ${incoming}.sequence > ${stored}.sequence))`;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function parseNamedKillmail(body: unknown): NamedKillmail {
  return JSON.parse(String(body)) as NamedKillmail;
}

function mergeNames(entries: readonly NamedKillmail[]) {
  const names: Record<string, string> = {};
  const tickers: Record<string, string> = {};
  for (const entry of entries) {
    Object.assign(names, entry.names);
    Object.assign(tickers, entry.tickers);
  }
  return { names, tickers };
}
