import { describe, expect, it } from "vitest";
import {
  ageMinutes,
  currentReports,
  freshness,
  REPORT_LIFETIME_MS,
  type Report,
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
