import { describe, expect, it } from "vitest";
import { type FeedFilter, feedEntries, sightingKeys } from "./report-feed.service";
import type { Report, ReportPilot, Sighting } from "./report.value";

const sighting = (at: number, ...names: string[]): Sighting => ({
  at,
  count: names.length,
  ships: [],
  pilots: names.map((name) => ({ name, link: `kill/${name}/${String(at)}` }) as ReportPilot),
});
const report = (
  systemId: number,
  enemies: Sighting | null,
  losses: Sighting | null = null,
): Report => ({ systemId, enemies, losses });

const reports = [
  report(1, sighting(100, "Alpha")),
  report(2, sighting(300, "Bravo"), sighting(50, "Charlie")),
  report(3, null, sighting(200, "Delta")),
  report(4, sighting(400, "Echo")),
];
const isKnown = (systemId: number) => systemId <= 4;
const distances = new Map([
  [1, 0],
  [2, 3],
  [3, 1],
]);
const all: FeedFilter = { sort: "newest", kind: "all", maxJumps: null };
const ids = (
  filter: Partial<FeedFilter>,
  from: ReadonlyMap<number, number> | null = distances,
): number[] =>
  feedEntries(reports, isKnown, from, { ...all, ...filter }).map(
    ({ report: { systemId } }) => systemId,
  );

describe("feedEntries", () => {
  it("lists the newest first, with the jumps to each system", () => {
    expect(ids({})).toEqual([4, 2, 3, 1]);
    expect(feedEntries(reports, isKnown, distances, all)[1]).toMatchObject({
      jumps: 3,
    });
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

  it("keeps one kind, and only that side of a report", () => {
    expect(ids({ kind: "enemies" })).toEqual([4, 2, 1]);
    expect(ids({ kind: "losses" })).toEqual([3, 2]);
    const entries = feedEntries(reports, isKnown, null, { ...all, kind: "losses" });
    expect(entries.map(({ report: { enemies } }) => enemies)).toEqual([null, null]);
  });

  it("shows intel with everything or by itself", () => {
    const intel = { ...sighting(500), notVisible: false, id: "a" };
    const both = [{ ...report(1, sighting(100, "Alpha")), intel }];
    const only = (kind: FeedFilter["kind"]) =>
      feedEntries(both, isKnown, null, { ...all, kind })[0]?.report;

    expect(only("all")?.intel).toBe(intel);
    expect(only("intel")).toMatchObject({ enemies: null, losses: null, intel });
    expect(only("enemies")?.intel).toBeNull();
    expect(only("losses")).toBeUndefined();
  });

  it("leaves out a system that is not known", () => {
    expect(feedEntries([report(9, sighting(1, "Zulu"))], isKnown, null, all)).toEqual([]);
  });
});

describe("sightingKeys", () => {
  it("has a new key for a newer intel line", () => {
    const withIntel = (id: string) => ({
      ...report(1, null),
      intel: { ...sighting(100), notVisible: false, id },
    });

    const [a, b] = [sightingKeys([withIntel("a")]), sightingKeys([withIntel("b")])];

    expect([...b.keys()].some((key) => a.has(key))).toBe(false);
  });

  it("has a new key for a new kill, and the same one otherwise", () => {
    const before = sightingKeys([report(1, sighting(100, "Alpha"))]);
    const again = sightingKeys([report(1, sighting(100, "Alpha"))]);
    const newer = sightingKeys([report(1, sighting(200, "Alpha"))]);

    expect([...again.keys()]).toEqual([...before.keys()]);
    expect([...newer.keys()].some((key) => before.has(key))).toBe(false);
    expect([...newer.values()]).toEqual([1]);
  });
});
