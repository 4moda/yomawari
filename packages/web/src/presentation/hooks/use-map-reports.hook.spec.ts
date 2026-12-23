import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { IntelLine } from "../../domain/intel-merge.service";
import type { Intel } from "./use-intel-reports.hook";
import type { Reports } from "./use-kill-reports.hook";
import { useMapReports } from "./use-map-reports.hook";

const NOW = 10_000_000;
const kills: Reports = {
  minutes: 10,
  reports: [],
  records: [],
  recordsTruncated: false,
  clockOffset: 0,
  now: 0,
  complete: true,
  contactsMissing: false,
  contactsLoading: false,
  loaded: true,
  failed: false,
  blockedUntil: null,
  staleSince: null,
  historyFrom: null,
  truncated: false,
  personalized: true,
};
const line: IntelLine = {
  id: "a",
  systemId: 30000142,
  at: NOW - 60_000,
  status: "sighting",
  pilots: [],
  ships: [],
  count: 2,
};
const intel: Intel = {
  lines: [line],
  seen: new Map(),
  now: NOW,
  loaded: true,
  failed: false,
  personalized: true,
};

const setUp = (first: Intel | null) =>
  renderHook(({ value }) => useMapReports(kills, value), { initialProps: { value: first } });

describe("useMapReports", () => {
  it("is the kill reports themselves without intel", () => {
    expect(setUp(null).result.current).toBe(kills);
  });

  it("merges intel in, keeping a report that says the same", () => {
    const { result, rerender } = setUp(intel);
    const [report] = result.current.reports;

    rerender({ value: { ...intel, lines: [{ ...line }], now: NOW + 1000 } });

    expect(report?.intel?.count).toBe(2);
    expect(result.current.reports[0]).toBe(report);
    expect(result.current).toMatchObject({ complete: true, now: NOW + 1000 });
  });

  it("does not call the reports complete without intel's answer", () => {
    const pending = { ...intel, lines: [], loaded: false };

    expect(setUp(pending).result.current).toMatchObject({ complete: false, intelPending: true });
    expect(setUp({ ...intel, failed: true }).result.current).toMatchObject({
      complete: false,
      intelFailed: true,
    });
  });

  it("counts the contacts as loading while intel is there before the kill reports", () => {
    const show = (state: Partial<Reports>) =>
      renderHook(() => useMapReports({ ...kills, ...state }, { ...intel, personalized: false }))
        .result.current;

    expect(show({ loaded: false, personalized: false })).toMatchObject({
      contactsMissing: true,
      contactsLoading: true,
    });
    expect(show({ loaded: false, failed: true })).toMatchObject({ contactsLoading: false });
    expect(show({})).toMatchObject({ contactsMissing: true, contactsLoading: false });
  });

  it("says when friends may show as enemies", () => {
    const { result } = setUp({ ...intel, personalized: false });

    expect(result.current).toMatchObject({ contactsMissing: true, personalized: false });
  });
});
