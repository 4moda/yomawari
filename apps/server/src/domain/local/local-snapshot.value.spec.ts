import { describe, expect, it } from "vitest";
import {
  LOCAL_MAX_PILOTS,
  LocalSnapshotTooLargeError,
  parseLocalSnapshot,
} from "./local-snapshot.value";

const NOW = new Date("2026-12-08T12:00:00Z");

describe("parseLocalSnapshot", () => {
  it("trims lines, ignores blanks, deduplicates case-insensitively keeping first spelling, and clones capturedAt", () => {
    const capturedAt = new Date(NOW);
    const snapshot = parseLocalSnapshot(
      "  Alice Pilot \r\n\n  Bob Pilot\nALICE PILOT\n  \t \nbob pilot\nCharlie",
      capturedAt,
    );

    capturedAt.setUTCFullYear(1999);

    expect(snapshot).toEqual({
      names: ["Alice Pilot", "Bob Pilot", "Charlie"],
      capturedAt: NOW,
    });
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.names)).toBe(true);
  });

  it("handles empty or whitespace-only text", () => {
    expect(parseLocalSnapshot("  \n\r\n  ", NOW)).toEqual({
      names: [],
      capturedAt: NOW,
    });
  });

  it("accepts exactly LOCAL_MAX_PILOTS unique names and rejects one more", () => {
    const maxText = Array.from({ length: LOCAL_MAX_PILOTS }, (_, i) => `Pilot ${String(i)}`).join(
      "\n",
    );
    expect(parseLocalSnapshot(maxText, NOW).names).toHaveLength(LOCAL_MAX_PILOTS);

    // Duplicates beyond the limit do not count against the unique cap.
    expect(parseLocalSnapshot(`${maxText}\npilot 0\npilot 1`, NOW).names).toHaveLength(
      LOCAL_MAX_PILOTS,
    );

    const tooMany = `${maxText}\nPilot Overflow`;
    expect(() => parseLocalSnapshot(tooMany, NOW)).toThrow(LocalSnapshotTooLargeError);
  });

  it("rejects an invalid capturedAt Date", () => {
    expect(() => parseLocalSnapshot("Alice", new Date(Number.NaN))).toThrow(RangeError);
  });
});
