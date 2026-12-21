import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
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

const MAX_BYTES = 64 * 1024 * 1024;
const count = z.int().nonnegative();
const id = z.int().positive();
const participant = z.object({
  characterId: id.transform(toCharacterId).nullable(),
  corporationId: id.nullable(),
  allianceId: id.nullable(),
  shipTypeId: id.nullable(),
  shipGroupId: id.nullable(),
});
const kill = z.object({
  id,
  systemId: id.transform(toSystemId),
  occurredAt: z.iso.datetime(),
  victim: participant,
  attackers: z.array(participant),
  totalValue: z.number().nonnegative(),
});
const raw = z.object({ kill, publishedMs: count, sequence: count.optional() });
const labels = z.record(z.string(), z.string());
const named = z.object({
  killmail: kill
    .extend({
      sequence: count,
      publishedAt: z.iso.datetime(),
      cursor: count.optional(),
    })
    .transform(({ cursor, ...fields }) => (cursor === undefined ? fields : { ...fields, cursor })),
  names: labels,
  tickers: labels,
});
const latest = named.extend({ added: count, pending: z.boolean() });
const position = z.object({
  next: count.nullable(),
  older: count.nullable(),
  olderGaps: count,
  head: count,
  oldestMs: count.nullable(),
  lastAnswerMs: count,
  lastAskMs: count,
  catchingUp: z.boolean(),
  tipRetryAtMs: count,
  misses: count,
  skipped: count,
  checkHead: z.boolean().optional(),
  files: z
    .object({
      collectingSinceMs: count,
      sinceMs: count,
      oldestMs: count,
      latestForwardMs: count,
      forwardGapFromMs: count.nullable(),
      backfillGapToMs: count.nullable(),
      gaps: z.array(z.object({ fromMs: count, toMs: count })),
      lastSequence: count,
      caughtUpUntilMs: count,
    })
    .optional(),
});

const checkpoint = z.strictObject({
  v: z.literal(2),
  position: position.nullable(),
  blockedUntil: count,
  sequenceAsked: count,
  misses: z.array(count),
  lastCursor: count.nullable(),
  latestWritten: count.nullable(),
  historyWritten: count.nullable(),
  raw: z.array(raw),
  latest: z.array(latest),
  history: z.array(z.object({ systemId: id, entries: z.array(named).max(HISTORY_KILLS) })),
});

const legacy = z.strictObject({
  v: z.literal(1),
  tables: z.strictObject({
    value: z.array(z.object({ name: z.string(), value: z.string() })),
    miss: z.array(z.object({ at: count })),
    published_kill: z.array(z.object({ id, published: count, body: z.string() })),
    latest_kill: z.array(z.object({ id, added: count, body: z.string() })),
    history_kill: z.array(z.unknown()),
    history_system: z.array(z.unknown()),
  }),
});

/** v1 stores JSON rows from the first cloud rollout, before the first history rotation. */
function migrate(value: unknown) {
  const { tables } = legacy.parse(value);
  if (tables.history_kill.length || tables.history_system.length)
    throw new Error("Previous Feed history must be migrated before importing this checkpoint.");
  const fields = new Map(tables.value.map((row) => [row.name, row.value]));
  const number = (key: string) => (fields.has(key) ? Number(fields.get(key)) : null);
  return {
    v: 2,
    position: JSON.parse(fields.get("position") ?? "null") as unknown,
    blockedUntil: number("blockedUntil") ?? 0,
    sequenceAsked: number("sequenceAsked") ?? 0,
    lastCursor: number("lastCursor"),
    latestWritten: number("latestWritten"),
    historyWritten: number("historyWritten"),
    misses: tables.miss.map((row) => row.at),
    raw: tables.published_kill.map((row) => ({
      ...(JSON.parse(row.body) as object),
      publishedMs: row.published,
    })),
    latest: tables.latest_kill.map((row) => ({
      ...(JSON.parse(row.body) as object),
      added: row.added,
      pending: true,
    })),
    history: [],
  };
}

type Live = NamedKillmail & { added: number; pending: boolean };
const iso = (ms: number) => new Date(ms).toISOString();

function mergeNames(entries: readonly NamedKillmail[]) {
  const names: Record<string, string> = {};
  const tickers: Record<string, string> = {};
  for (const entry of entries) {
    Object.assign(names, entry.names);
    Object.assign(tickers, entry.tickers);
  }
  return { names, tickers };
}

function byOccurrence(a: NamedKillmail, b: NamedKillmail) {
  return (
    Date.parse(b.killmail.occurredAt) - Date.parse(a.killmail.occurredAt) ||
    b.killmail.id - a.killmail.id
  );
}

/** One Lambda invocation owns this state. Only the pending hourly delta travels with a checkpoint. */
export class CloudFeedStateRepository implements FeedState {
  private saved: FeedPosition | null = null;
  private blockedUntil = 0;
  private sequenceAsked = 0;
  private misses: number[] = [];
  private lastCursor: number | null = null;
  private latestWritten: number | null = null;
  private historyWritten: number | null = null;
  private readonly raw = new Map<number, FeedKill>();
  private readonly latest = new Map<number, Live>();
  private readonly history = new Map<number, NamedKillmail[]>();

  snapshot(): Uint8Array {
    const body = Buffer.from(
      JSON.stringify({
        v: 2,
        position: this.saved,
        blockedUntil: this.blockedUntil,
        sequenceAsked: this.sequenceAsked,
        misses: this.misses,
        lastCursor: this.lastCursor,
        latestWritten: this.latestWritten,
        historyWritten: this.historyWritten,
        raw: [...this.raw.values()],
        latest: [...this.latest.values()],
        history: Array.from(this.history, ([systemId, entries]) => ({ systemId, entries })),
      }),
    );
    if (body.byteLength > MAX_BYTES) throw new Error("Feed checkpoint exceeds its bounded size.");
    return gzipSync(body);
  }

  restoreSnapshot(bytes: Uint8Array): void {
    if (
      this.saved ||
      this.blockedUntil ||
      this.sequenceAsked ||
      this.misses.length ||
      this.latest.size ||
      this.raw.size ||
      this.history.size
    )
      throw new Error("Feed checkpoint requires an empty state.");
    const value: unknown = JSON.parse(
      gunzipSync(bytes, { maxOutputLength: MAX_BYTES }).toString("utf8"),
    );
    const data = checkpoint.parse(
      typeof value === "object" && value && "v" in value && value.v === 1 ? migrate(value) : value,
    );
    const kills = data.raw.map(({ kill, sequence, publishedMs }) => ({
      kill: createKillmail({
        ...kill,
        ...(sequence === undefined ? {} : { sequence }),
        occurredAt: new Date(kill.occurredAt),
      }),
      publishedMs,
      ...(sequence === undefined ? {} : { sequence }),
    }));
    this.saved = data.position as FeedPosition | null;
    this.blockedUntil = data.blockedUntil;
    this.sequenceAsked = data.sequenceAsked;
    this.misses = data.misses;
    this.lastCursor = data.lastCursor;
    this.latestWritten = data.latestWritten;
    this.historyWritten = data.historyWritten;
    for (const file of kills) this.raw.set(file.kill.id, file);
    for (const row of data.latest) this.latest.set(row.killmail.id, row);
    for (const row of data.history) this.history.set(row.systemId, row.entries);
  }

  position() {
    return this.saved;
  }
  blockedUntilMs() {
    return this.blockedUntil;
  }
  block(untilMs: number) {
    this.blockedUntil = Math.max(this.blockedUntil, untilMs);
  }
  sequenceAskedMs() {
    return this.sequenceAsked;
  }
  markSequenceAsked(atMs: number) {
    this.sequenceAsked = atMs;
  }
  addMiss(atMs: number, keepSinceMs: number) {
    this.misses = this.missesSince(keepSinceMs);
    this.misses.push(atMs);
  }
  missesSince(sinceMs: number) {
    return this.misses.filter((at) => at > sinceMs).sort((a, b) => a - b);
  }
  private prune(cutoffMs: number) {
    for (const [id, file] of this.raw) if (file.publishedMs < cutoffMs) this.raw.delete(id);
  }
  recentKills(cutoffMs: number) {
    this.prune(cutoffMs);
    return [...this.raw.values()].sort(
      (a, b) => a.publishedMs - b.publishedMs || a.kill.id - b.kill.id,
    );
  }

  commit(
    position: FeedPosition,
    clear: boolean,
    added: FeedKill | null,
    cutoffMs: number,
    files?: FeedFileWrite,
  ) {
    const publication =
      position.files && files ? this.writeFiles(files, position.files.lastSequence) : undefined;
    if (clear) this.raw.clear();
    if (added) {
      this.raw.set(added.kill.id, added);
      this.prune(cutoffMs);
    }
    this.saved = position;
    return publication;
  }

  filesDue(nowMs: number) {
    return this.historyWritten !== null && nowMs >= this.historyWritten + HISTORY_INTERVAL_MS;
  }

  private writeFiles({ nowMs, entries, current }: FeedFileWrite, highWater: number) {
    let cursor = this.lastCursor ?? highWater;
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error("Invalid publication cursor");
    // Stage accepted rows first so cursor exhaustion cannot partially commit a batch.
    const changed = new Map<number, Live>();
    const accept = (entry: NamedKillmail) => {
      const { id, sequence, publishedAt } = entry.killmail;
      const prior = (changed.get(id) ?? this.latest.get(id))?.killmail;
      if (
        prior &&
        (prior.publishedAt > publishedAt ||
          (prior.publishedAt === publishedAt && prior.sequence >= sequence))
      )
        return undefined;
      if (!Number.isSafeInteger(++cursor)) throw new Error("Publication cursor exhausted");
      const result = { ...entry, killmail: { ...entry.killmail, cursor } };
      changed.set(id, { ...result, added: nowMs, pending: true });
      return result;
    };
    for (const entry of entries) accept(entry);
    const publication = current && accept(current);
    for (const [id, row] of changed) this.latest.set(id, row);
    this.lastCursor = cursor;
    this.latestWritten = nowMs;
    if (this.filesDue(nowMs)) this.rotate(nowMs);
    this.historyWritten ??= nowMs;
    return publication;
  }

  private rotate(nowMs: number) {
    for (const [id, row] of this.latest) {
      if (row.pending) {
        const { killmail, names, tickers } = row;
        const entries = this.history.get(killmail.systemId) ?? [];
        entries.push({ killmail, names, tickers });
        this.history.set(killmail.systemId, entries);
        row.pending = false;
      }
      if (row.added < nowMs - HISTORY_INTERVAL_MS) this.latest.delete(id);
    }
    for (const entries of this.history.values()) {
      entries.sort(byOccurrence);
      if (entries.length > HISTORY_KILLS) entries.length = HISTORY_KILLS;
    }
    this.historyWritten = nowMs;
  }

  historyWrittenSince(atMs: number): number[] {
    return this.historyWritten !== null && this.historyWritten >= atMs
      ? [...this.history.keys()].sort((a, b) => a - b)
      : [];
  }
  clearHistory() {
    this.history.clear();
  }
  systemKillmails(systemId: number): SystemKillmails | null {
    const entries = this.history.get(systemId);
    if (!entries || this.historyWritten === null) return null;
    return {
      v: 1,
      systemId,
      updatedAt: iso(this.historyWritten),
      ...mergeNames(entries),
      killmails: entries.map((row) => row.killmail),
    };
  }

  latestKillmails(nowMs: number): LatestKillmails | null {
    const position = this.saved;
    if (!position?.files || this.latestWritten === null) return null;
    const files = position.files;
    const caughtUp = files.caughtUpUntilMs >= nowMs && this.blockedUntil <= nowMs;
    const entries = [...this.latest.values()].sort(
      (a, b) => b.killmail.sequence - a.killmail.sequence || b.killmail.id - a.killmail.id,
    );
    return {
      v: 1,
      generatedAt: iso(this.latestWritten),
      lastSequence: files.lastSequence,
      ...(this.lastCursor === null ? {} : { lastCursor: this.lastCursor }),
      coverage: {
        collectingSince: iso(files.collectingSinceMs),
        since: iso(caughtUp ? files.sinceMs : Math.max(files.sinceMs, position.lastAnswerMs)),
        updatedAt: iso(position.lastAnswerMs),
        caughtUp,
        blockedUntil: this.blockedUntil > nowMs ? iso(this.blockedUntil) : null,
        gaps: files.gaps.map(({ fromMs, toMs }) => ({ from: iso(fromMs), to: iso(toMs) })),
      },
      ...mergeNames(entries),
      killmails: entries.map(({ killmail, added }) => ({ ...killmail, addedAt: iso(added) })),
    };
  }
}
