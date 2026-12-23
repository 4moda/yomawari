import { describe, expect, it } from "vitest";
import {
  activeBlockedUntil,
  evaluateKillReportStatus,
  isKillReportComplete,
  KILL_REPORTS_STALE_MS,
  staleSince,
  type KillReportCoverage,
} from "./kill-report-status.usecase";

const OBSERVED = "2026-12-12T12:00:00.000Z";
const NOW = Date.parse("2030-01-01T00:00:00.000Z"); // skewed local clock
const OFFSET = NOW - Date.parse(OBSERVED);

const liveUpdate = {
  status: "live" as const,
  incomplete: false,
  blockedUntil: null as string | null,
  offset: OFFSET,
};

const fullCoverage: KillReportCoverage = {
  historyFrom: null,
  truncated: false,
  recordsTruncated: false,
};

describe("activeBlockedUntil", () => {
  it("returns the clock-adjusted deadline only while it is still in the future", () => {
    expect(activeBlockedUntil(liveUpdate, NOW)).toBeNull();
    expect(activeBlockedUntil({ ...liveUpdate, blockedUntil: OBSERVED }, NOW)).toBeNull();
    expect(
      activeBlockedUntil({ ...liveUpdate, blockedUntil: "2026-12-12T11:59:59.000Z" }, NOW),
    ).toBeNull();
    expect(
      activeBlockedUntil({ ...liveUpdate, blockedUntil: "2026-12-12T12:05:00.000Z" }, NOW),
    ).toBe(NOW + 5 * 60_000);
  });
});

describe("staleSince", () => {
  it("gives the last time the feed worked once it is too long ago by the server's clock", () => {
    const update = { offset: OFFSET, checkedAt: Date.parse(OBSERVED) };
    expect(staleSince(update, NOW + KILL_REPORTS_STALE_MS - 1)).toBeNull();
    expect(staleSince(update, NOW + KILL_REPORTS_STALE_MS)).toBe(update.checkedAt);
    expect(staleSince({ ...update, checkedAt: null }, NOW + KILL_REPORTS_STALE_MS)).toBeNull();
  });
});

describe("evaluateKillReportStatus and isKillReportComplete", () => {
  it("marks a live, unblocked feed with full coverage as estimable and complete", () => {
    const state = evaluateKillReportStatus(liveUpdate, NOW);
    expect(state).toEqual({ blockedUntil: null, failed: false, canEstimateIntelHull: true });
    expect(isKillReportComplete(state, fullCoverage)).toBe(true);
  });

  it.each([
    ["disconnected", true],
    ["unavailable", true],
    ["unauthenticated", true],
    ["connecting", false],
    ["syncing", false],
  ] as const)("treats %s as neither estimable nor complete (failed=%s)", (status, failed) => {
    const state = evaluateKillReportStatus({ ...liveUpdate, status }, NOW);
    expect(state).toEqual({ blockedUntil: null, failed, canEstimateIntelHull: false });
    expect(isKillReportComplete(state, fullCoverage)).toBe(false);
  });

  it("blocks both estimation and completeness while blocked, then recovers once expired", () => {
    const blocked = evaluateKillReportStatus(
      { ...liveUpdate, blockedUntil: "2026-12-12T12:30:00.000Z" },
      NOW,
    );
    expect(blocked).toEqual({
      blockedUntil: NOW + 30 * 60_000,
      failed: true,
      canEstimateIntelHull: false,
    });
    expect(isKillReportComplete(blocked, fullCoverage)).toBe(false);

    const recovered = evaluateKillReportStatus(
      { ...liveUpdate, blockedUntil: "2026-12-12T12:30:00.000Z" },
      NOW + 30 * 60_000,
    );
    expect(recovered).toEqual({
      blockedUntil: null,
      failed: false,
      canEstimateIntelHull: true,
    });
    expect(isKillReportComplete(recovered, fullCoverage)).toBe(true);
  });

  it("disables both estimation and completeness when stream history is incomplete", () => {
    const gapped = evaluateKillReportStatus({ ...liveUpdate, incomplete: true }, NOW);
    expect(gapped).toEqual({ blockedUntil: null, failed: false, canEstimateIntelHull: false });
    expect(isKillReportComplete(gapped, fullCoverage)).toBe(false);

    const recovered = evaluateKillReportStatus({ ...liveUpdate, incomplete: false }, NOW);
    expect(recovered.canEstimateIntelHull).toBe(true);
    expect(isKillReportComplete(recovered, fullCoverage)).toBe(true);
  });

  it.each([
    ["warming up", { ...fullCoverage, historyFrom: NOW - 600_000 }],
    ["systems truncated", { ...fullCoverage, truncated: true }],
    ["records truncated", { ...fullCoverage, recordsTruncated: true }],
  ])(
    "keeps estimation enabled when only display coverage is incomplete (%s)",
    (_label, coverage) => {
      const state = evaluateKillReportStatus(liveUpdate, NOW);
      expect(state.canEstimateIntelHull).toBe(true);
      expect(isKillReportComplete(state, coverage)).toBe(false);
    },
  );
});
