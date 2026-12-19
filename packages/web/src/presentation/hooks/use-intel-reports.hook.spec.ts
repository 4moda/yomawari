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

function setUp(
  reports: IntelApi["reports"],
  characterId: number | null = 91,
  proof?: Pick<IntelApi, "getProofRevision" | "subscribeToProof">,
) {
  const first: { id: number | null; minutes?: ReportMinutes; sessionKey?: string } = {
    id: characterId,
  };
  return renderHook(
    ({ id, minutes = 10, sessionKey }) => useIntelReports(id, null, minutes, null, sessionKey),
    {
      initialProps: first,
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(IntelApiProvider, { api: { reports, ...proof }, children }),
    },
  );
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

  it("immediately removes old friendly classification on socket loss while keeping plain local Intel", async () => {
    const [report] = answer.reports;
    if (!report) throw new Error("Expected an Intel report");
    const reports = vi
      .fn<IntelApi["reports"]>()
      .mockResolvedValueOnce({
        kind: "ok",
        value: {
          ...answer,
          reports: [
            {
              ...report,
              pilots: [
                {
                  characterId: 1,
                  name: "Synthetic friend",
                  corporationId: null,
                  corporationName: null,
                  allianceId: null,
                  allianceName: null,
                  ticker: null,
                  friendly: true,
                },
              ],
            },
          ],
        },
      })
      .mockResolvedValue({ kind: "error", code: "internal" });
    let revision = 0;
    let notify = () => {};
    const { result } = setUp(reports, 91, {
      getProofRevision: () => revision,
      subscribeToProof: (listener) => {
        notify = listener;
        return () => {};
      },
    });
    await wait(0);
    expect(result.current?.lines[0]?.pilots[0]?.friendly).toBe(true);
    act(() => {
      revision += 1;
      notify();
    });
    expect(result.current?.lines[0]?.pilots[0]?.friendly).toBe(false);
    expect(result.current?.personalized).toBe(false);
    await wait(0);
    expect(result.current?.lines[0]?.pilots[0]?.friendly).toBe(false);
    expect(result.current?.personalized).toBe(false);
  });

  it("immediately clears old reports when same-character scopes change, discarding any pending answer", async () => {
    const reports = vi
      .fn<IntelApi["reports"]>()
      .mockResolvedValueOnce({ kind: "ok", value: answer });
    let finish!: (value: Awaited<ReturnType<IntelApi["reports"]>>) => void;
    reports
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockImplementation(() => new Promise(() => undefined));
    const { result, rerender } = setUp(reports);
    await wait(0);
    expect(result.current?.lines).toHaveLength(1);
    await wait(KILL_REPORTS_POLL_MS);
    rerender({ id: 91, sessionKey: "new scopes" });
    expect(result.current).toMatchObject({ lines: [], loaded: false });
    expect(reports).toHaveBeenCalledTimes(3);
    rerender({ id: 91 });
    finish({ kind: "ok", value: answer });
    await wait(0);
    expect(result.current).toMatchObject({ lines: [], loaded: false });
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
