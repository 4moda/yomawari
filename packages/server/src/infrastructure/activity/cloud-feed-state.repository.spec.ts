import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import type { FeedPosition } from "../../application/activity/killmail-feed.port";
import {
  HISTORY_INTERVAL_MS as hour,
  HISTORY_KILLS,
  type NamedKillmail,
} from "../../application/activity/killmail-files.port";
import { CloudFeedStateRepository } from "./cloud-feed-state.repository";

const now = hour * 5;
const system = 30000001;
const position: FeedPosition = {
  next: 41,
  older: null,
  olderGaps: 0,
  head: 40,
  oldestMs: 1000,
  lastAnswerMs: now,
  lastAskMs: now,
  catchingUp: false,
  tipRetryAtMs: 0,
  misses: 0,
  skipped: 0,
  files: {
    collectingSinceMs: 1000,
    sinceMs: 2000,
    oldestMs: 1000,
    latestForwardMs: 1000,
    forwardGapFromMs: null,
    backfillGapToMs: null,
    gaps: [{ fromMs: 3000, toMs: 4000 }],
    lastSequence: 40,
    caughtUpUntilMs: now + 1000,
  },
};
function entry(id: number, sequence = id, publishedMs = now, systemId = system): NamedKillmail {
  const kill = createKillmail({
    id,
    sequence,
    systemId,
    occurredAt: new Date(id * 1000),
    totalValue: 1,
    victim: {
      characterId: null,
      corporationId: 7,
      allianceId: null,
      shipTypeId: 8,
      shipGroupId: 9,
    },
    attackers: [],
  });
  return {
    killmail: {
      ...kill,
      sequence,
      occurredAt: kill.occurredAt.toISOString(),
      publishedAt: new Date(publishedMs).toISOString(),
    },
    names: { 7: "Corp" },
    tickers: { 7: "ABC" },
  };
}

function legacy(history = false) {
  const row = entry(1, 40);
  return gzipSync(
    JSON.stringify({
      v: 1,
      tables: {
        value: Object.entries({
          position: JSON.stringify(position),
          blockedUntil: String(now + 1),
          sequenceAsked: String(now - 100),
          historyWritten: String(now),
          latestWritten: String(now),
          lastCursor: "41",
        }).map(([name, value]) => ({ name, value })),
        miss: [{ at: now - 2 }],
        published_kill: [
          { id: 1, published: now, body: JSON.stringify({ kill: row.killmail, sequence: 40 }) },
        ],
        latest_kill: [
          {
            id: 1,
            sequence: 40,
            system,
            occurred: 1000,
            added: now,
            body: JSON.stringify({ ...row, killmail: { ...row.killmail, cursor: 41 } }),
          },
        ],
        history_kill: [],
        history_system: history ? [{ system, written: now }] : [],
      },
    }),
  );
}
function restore(bytes: Uint8Array) {
  const state = new CloudFeedStateRepository();
  state.restoreSnapshot(bytes);
  return state;
}
describe("Cloud Feed state", () => {
  it("migrates a v1 checkpoint, keeps coverage and limits, and writes v2", () => {
    const first = restore(legacy());
    const bytes = first.snapshot();
    expect(JSON.parse(gunzipSync(bytes).toString())).toMatchObject({ v: 2 });
    const state = restore(bytes);
    expect(state.position()).toEqual(position);
    expect(state.recentKills(now)).toMatchObject([
      { kill: { id: 1, occurredAt: new Date(1000) }, publishedMs: now, sequence: 40 },
    ]);
    expect(state.recentKills(now + 1)).toEqual([]);
    state.block(now);
    expect(state.blockedUntilMs()).toBe(now + 1);
    expect(state.sequenceAskedMs()).toBe(now - 100);
    state.markSequenceAsked(now);
    state.addMiss(now - 1, now - 2);
    expect(state.missesSince(0)).toEqual([now - 1]);
    expect(state.latestKillmails(now)).toMatchObject({
      lastCursor: 41,
      coverage: {
        caughtUp: false,
        since: new Date(now).toISOString(),
        blockedUntil: new Date(now + 1).toISOString(),
      },
    });
    expect(state.latestKillmails(now + 1)).toMatchObject({
      coverage: {
        caughtUp: true,
        since: new Date(2000).toISOString(),
        gaps: [{ from: new Date(3000).toISOString(), to: new Date(4000).toISOString() }],
      },
    });
    expect(
      state.commit(position, false, null, 0, { nowMs: now + 1, entries: [], current: entry(2) })
        ?.killmail.cursor,
    ).toBe(42);
    expect(() => {
      state.restoreSnapshot(bytes);
    }).toThrow("empty");
  });
  it("refuses to discard v1 history", () => {
    expect(() => restore(legacy(true))).toThrow("history");
  });
  it("orders duplicate publications by publish time then sequence, without consuming cursors", () => {
    const state = new CloudFeedStateRepository();
    const write = (current: NamedKillmail) =>
      state.commit(position, false, null, 0, { nowMs: now, entries: [], current });
    expect(write(entry(1, 10))?.killmail.cursor).toBe(41);
    expect(write(entry(1, 11, now - 1))).toBeUndefined();
    expect(write(entry(1, 10))).toBeUndefined();
    expect(write(entry(1, 11))?.killmail.cursor).toBe(42);
    expect(write(entry(1, 1, now + 1))?.killmail.cursor).toBe(43);
    expect(state.latestKillmails(now)?.killmails).toMatchObject([
      { id: 1, cursor: 43, sequence: 1 },
    ]);
  });
  it("pins only this rotation's newest hundred per system and trims strictly by added time", () => {
    const state = new CloudFeedStateRepository();
    const rows = Array.from({ length: HISTORY_KILLS + 1 }, (_, i) => entry(i + 1));
    state.commit(position, false, null, 0, {
      nowMs: now,
      entries: [...rows, entry(200, 2, now, system + 1)],
    });
    expect(state.filesDue(now + hour - 1)).toBe(false);
    expect(state.filesDue(now + hour)).toBe(true);
    state.commit(position, false, null, 0, { nowMs: now + hour, entries: [] });
    const next = restore(state.snapshot());
    expect(next.historyWrittenSince(now + hour)).toEqual([system, system + 1]);
    expect(next.historyWrittenSince(now + hour + 1)).toEqual([]);
    const history = next.systemKillmails(system);
    expect(history?.killmails).toHaveLength(HISTORY_KILLS);
    expect(history?.killmails[0]?.id).toBe(101);
    expect(history?.killmails.at(-1)?.id).toBe(2);
    expect(next.latestKillmails(now + hour)?.killmails).toHaveLength(102);
    next.clearHistory();
    const resumed = restore(next.snapshot());
    expect(resumed.systemKillmails(system)).toBeNull();
    resumed.commit(position, false, null, 0, { nowMs: now + 2 * hour, entries: [entry(300)] });
    expect(resumed.systemKillmails(system)?.killmails).toMatchObject([{ id: 300 }]);
    expect(resumed.historyWrittenSince(0)).toEqual([system]);
    expect(resumed.latestKillmails(now + 2 * hour)?.killmails).toMatchObject([{ id: 300 }]);
  });
});
