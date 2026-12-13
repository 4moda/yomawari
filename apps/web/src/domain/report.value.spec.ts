import { describe, expect, it } from "vitest";
import {
  ageMinutes,
  currentReports,
  freshness,
  REPORT_LIFETIME_MS,
  type Report,
  sameAges,
  shareReports,
  type Sighting,
} from "./report.value";

const NOW = 10_000_000;
const MINUTE = 60_000;
const seen = (minutesAgo: number): Sighting => ({
  at: NOW - minutesAgo * MINUTE,
  count: 1,
  ships: [],
  pilots: [],
});
const report = (
  systemId: number,
  enemies: Sighting | null,
  losses: Sighting | null = null,
): Report => ({ systemId, source: "zkillboard", enemies, losses });

describe("report", () => {
  it("gets older in four steps", () => {
    expect([0, 3, 7, 12].map((m) => freshness(NOW - m * MINUTE, NOW))).toEqual([
      "new",
      "recent",
      "older",
      "stale",
    ]);
  });

  it("counts whole minutes, never below zero", () => {
    expect(ageMinutes(NOW - 2.9 * MINUTE, NOW)).toBe(2);
    expect(ageMinutes(NOW + MINUTE, NOW)).toBe(0);
  });

  it("drops each side after the lifetime, and orders the newest first", () => {
    const gone = seen(REPORT_LIFETIME_MS / MINUTE);

    const result = currentReports(
      [report(1, seen(8), null), report(2, gone, seen(2)), report(3, gone, null)],
      NOW,
    );

    expect(result).toEqual([report(2, null, seen(2)), report(1, seen(8), null)]);
  });
});

describe("shareReports", () => {
  const known = [report(1, seen(1)), report(2, seen(2))];

  it("is the list from before when nothing changed", () => {
    expect(shareReports(known, [report(1, seen(1)), report(2, seen(2))])).toBe(known);
  });

  it("keeps the object of a report that did not change", () => {
    const next = shareReports(known, [report(2, seen(0)), report(1, seen(1))]);

    expect(next).toEqual([report(2, seen(0)), report(1, seen(1))]);
    expect(next[1]).toBe(known[0]);
  });
});

describe("sameAges", () => {
  it("holds until a side gets a minute older", () => {
    const both = report(1, seen(1), seen(2.5));

    expect(sameAges(both, NOW, NOW + 20_000)).toBe(true);
    expect(sameAges(both, NOW, NOW + 40_000)).toBe(false);
  });
});
