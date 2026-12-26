import { describe, expect, it } from "vitest";
import {
  DEFAULT_FEED_FILTER,
  type FeedFilter,
  feedEntries,
  sightingKeys,
} from "./report-feed.service";
import type { IntelSighting, KillRecord, Report } from "./report.value";

const kill = (killmailId: number, systemId: number, at: number) =>
  ({ killmailId, systemId, at }) as KillRecord;
const intel = (id: string, at: number): IntelSighting => ({
  id,
  at,
  count: 1,
  ships: [],
  pilots: [],
  notVisible: false,
});
const report = (systemId: number, said: IntelSighting | null): Report => ({
  systemId,
  enemies: null,
  losses: null,
  intel: said,
});

const records = [
  kill(1, 1, 100),
  kill(2, 2, 300),
  kill(3, 2, 50),
  kill(4, 3, 200),
  kill(5, 4, 400),
];
const isKnown = (systemId: number) => systemId <= 4;
const distances = new Map([
  [1, 0],
  [2, 3],
  [3, 1],
]);
const all: FeedFilter = { sort: "newest", kind: "all", maxJumps: null, characterId: null };
const ids = (
  filter: Partial<FeedFilter>,
  from: ReadonlyMap<number, number> | null = distances,
): number[] =>
  feedEntries([], records, isKnown, from, { ...all, ...filter }).map(({ systemId }) => systemId);

describe("feedEntries", () => {
  it("starts with the nearest, within 10 jumps, of both sources", () => {
    expect(DEFAULT_FEED_FILTER).toEqual({
      sort: "nearest",
      kind: "all",
      maxJumps: 10,
      characterId: null,
    });
  });

  it("lists a system once, with its kills and jumps, the newest first", () => {
    expect(ids({})).toEqual([4, 2, 3, 1]);
    const second = feedEntries([], records, isKnown, distances, all)[1];
    expect(second).toMatchObject({ jumps: 3, at: 300 });
    expect(second?.kills.map((k) => k.killmailId)).toEqual([2, 3]);
  });

  it("lists the nearest first, a system without a way last", () => {
    expect(ids({ sort: "nearest" })).toEqual([1, 3, 2, 4]);
  });

  it("keeps to the jumps asked for", () => {
    expect(ids({ maxJumps: 1 })).toEqual([3, 1]);
  });

  it("ignores the jumps and the nearest sort without a known place", () => {
    expect(ids({ sort: "nearest", maxJumps: 1 }, null)).toEqual([4, 2, 3, 1]);
  });

  it("keeps to one source", () => {
    const reports = [report(1, intel("a", 500)), report(2, null)];
    const of = (kind: FeedFilter["kind"]) =>
      feedEntries(reports, [kill(1, 1, 100), kill(2, 2, 300)], isKnown, null, { ...all, kind }).map(
        ({ systemId, kills, intel: said }) => [systemId, kills.length, said?.id ?? null],
      );

    expect(of("all")).toEqual([
      [1, 1, "a"],
      [2, 1, null],
    ]);
    expect(of("killmail")).toEqual([
      [2, 1, null],
      [1, 1, null],
    ]);
    expect(of("intel")).toEqual([[1, 0, "a"]]);
  });

  it("leaves out a system that is not known", () => {
    expect(feedEntries([], [kill(1, 9, 1)], isKnown, null, all)).toEqual([]);
  });
});

describe("sightingKeys", () => {
  it("has a new key for a newer intel line and for a new kill, and the same ones otherwise", () => {
    const before = sightingKeys([report(1, intel("a", 1))], [kill(1, 2, 1)]);
    const again = sightingKeys([report(1, intel("a", 2))], [kill(1, 2, 2)]);
    const newer = sightingKeys([report(1, intel("b", 3))], [kill(2, 2, 3)]);

    expect([...again.keys()]).toEqual([...before.keys()]);
    expect([...newer.keys()].some((key) => before.has(key))).toBe(false);
    expect([...newer.values()]).toEqual([2, 1]);
  });

  it("has a new key when the pod of a known kill turns up", () => {
    const pod = { killmailId: 2, occurredAt: "2026-12-12T12:00:00.000Z", totalValue: 1 };
    const before = sightingKeys([], [{ ...kill(1, 7, 1), pod: null }]);
    const after = sightingKeys([], [{ ...kill(1, 7, 2), pod }]);

    expect([...after].filter(([key]) => !before.has(key))).toEqual([["kill 2", 7]]);
  });
});
