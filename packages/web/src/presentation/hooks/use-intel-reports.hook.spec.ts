import type { IntelReportsResponse } from "@yomawari/shared/intel";
import type { ReportMinutes } from "@yomawari/shared/settings";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntelApi } from "../../application/intel-api.port";
import { IntelApiProvider } from "../providers/intel-api.provider";
import { useIntelReports } from "./use-intel-reports.hook";
import { KILL_REPORTS_POLL_MS } from "./use-kill-reports.hook";

const NOW = Date.parse("2030-01-01T00:00:00Z"); // this computer's clock is off

const answer: IntelReportsResponse = {
  observedAt: "2026-12-14T12:00:00.000Z",
  personalized: true,
  reports: [
    {
      systemId: 30000142,
      gateSystemId: null,
      reportedAt: "2026-12-14T11:58:00.000Z",
      status: "sighting",
      pilots: [],
      ships: [],
      count: 3,
      notes: [],
    },
  ],
};

function setUp(reports: IntelApi["reports"], characterId: number | null = 91) {
  const first: { id: number | null; minutes?: ReportMinutes } = { id: characterId };
  return renderHook(({ id, minutes = 10 }) => useIntelReports(id, null, minutes), {
    initialProps: first,
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(IntelApiProvider, { api: { reports }, children }),
  });
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useIntelReports", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks nothing while logged out", async () => {
    const reports = vi.fn<IntelApi["reports"]>();

    const { result } = setUp(reports, null);
    await wait(60_000);

    expect(result.current).toBeNull();
    expect(reports).not.toHaveBeenCalled();
  });

  it("gives the lines on this computer's clock, asked again and again", async () => {
    const reports = vi.fn<IntelApi["reports"]>(() =>
      Promise.resolve({ kind: "ok", value: answer }),
    );

    const { result } = setUp(reports);
    await wait(0);

    expect(reports).toHaveBeenCalledWith(10, 91);
    expect(result.current).toMatchObject({ loaded: true, failed: false });
    expect(result.current?.lines).toMatchObject([{ at: NOW - 2 * 60_000, count: 3 }]);
    await wait(KILL_REPORTS_POLL_MS);
    expect(reports).toHaveBeenCalledTimes(2);
  });

  it("keeps the lines over a failure until they are too old", async () => {
    const reports = vi
      .fn<IntelApi["reports"]>(() => Promise.reject(new Error("down")))
      .mockResolvedValueOnce({ kind: "ok", value: answer });

    const { result } = setUp(reports);
    await wait(0);
    await wait(KILL_REPORTS_POLL_MS);

    expect(result.current).toMatchObject({ failed: true, loaded: true });
    expect(result.current?.lines).toHaveLength(1);
    await wait(9 * 60_000);
    expect(result.current?.lines).toEqual([]);
  });

  it("remembers where pilots were seen over a change of the duration", async () => {
    const pilot = {
      characterId: 1,
      name: "Some Pilot",
      corporationId: null,
      corporationName: null,
      allianceId: null,
      allianceName: null,
      ticker: null,
      friendly: false,
    };
    const [report] = answer.reports;
    const withPilot = { ...answer, reports: report ? [{ ...report, pilots: [pilot] }] : [] };
    const reports = vi
      .fn<IntelApi["reports"]>(() =>
        Promise.resolve({ kind: "ok", value: { ...answer, reports: [] } }),
      )
      .mockResolvedValueOnce({ kind: "ok", value: withPilot });
    const { result, rerender } = setUp(reports);
    await wait(0);
    await wait(6 * 60_000); // older than the shortest duration

    rerender({ id: 91, minutes: 5 });
    await wait(0);
    rerender({ id: 91, minutes: 30 });
    await wait(0);

    expect(reports).toHaveBeenLastCalledWith(30, 91);
    expect(result.current?.seen.get(1)).toEqual({ systemId: 30000142, at: NOW - 2 * 60_000 });
  });

  it("shows nothing of another character", async () => {
    const reports = vi.fn<IntelApi["reports"]>(() =>
      Promise.resolve({ kind: "ok", value: answer }),
    );
    const { result, rerender } = setUp(reports);
    await wait(0);
    reports.mockReturnValue(new Promise(() => undefined));

    rerender({ id: 92 });

    expect(result.current).toMatchObject({ lines: [], loaded: false });
    expect(reports).toHaveBeenLastCalledWith(10, 92);
  });
});
