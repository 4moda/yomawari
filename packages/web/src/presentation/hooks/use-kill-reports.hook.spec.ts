import type { RecentKillsResponse, RecentPilotDto } from "@yomawari/shared/activity";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityApi, KillReportUpdate } from "../../application/activity-api.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { useKillReports } from "./use-kill-reports.hook";

const OBSERVED = "2026-12-12T12:00:00.000Z";
const NOW = Date.parse("2030-01-01T00:00:00Z"); // this computer's clock is off

const pilot = (characterId: number, lastSeenAt: string, friendly = false): RecentPilotDto => ({
  characterId,
  name: `Pilot ${String(characterId)}`,
  corporationId: null,
  corporationName: null,
  allianceId: null,
  allianceName: null,
  shipTypeId: 22456,
  shipGroupId: 541,
  shipName: "Sabre",
  ticker: null,
  killmailId: 1000 + characterId,
  lastSeenAt,
  friendly,
});
const side = (pilots: RecentPilotDto[]) => ({
  playerCount: pilots.length,
  friendlyCount: pilots.filter((p) => p.friendly).length,
  ships:
    pilots.length === 0
      ? []
      : [
          {
            shipGroupId: 541,
            shipTypeId: 22456,
            shipName: "Sabre",
            count: pilots.length,
            friendlyCount: pilots.filter((p) => p.friendly).length,
          },
        ],
  pilots,
});
const answer: RecentKillsResponse = {
  observedAt: OBSERVED,
  since: "2026-12-12T11:50:00.000Z",
  truncated: false,
  personalized: true,
  records: [],
  recordsTruncated: false,
  kills: [
    {
      killmailId: 1,
      systemId: 30000142,
      occurredAt: "2026-12-12T11:58:00.000Z",
      victimCharacterId: null,
      victimName: null,
      victimCorporationName: null,
      victimAllianceId: null,
      victimAllianceName: null,
      victimShipTypeId: null,
      victimShipGroupId: null,
      victimShipName: null,
      killCount: 1,
      newestKillAt: "2026-12-12T11:58:00.000Z",
      attackers: side([
        pilot(1, "2026-12-12T11:58:00.000Z"),
        pilot(2, "2026-12-12T11:59:00.000Z", true),
      ]),
      losses: {
        ...side([pilot(3, "2026-12-12T11:57:00.000Z", true)]),
        latestAt: "2026-12-12T11:57:00.000Z",
      },
    },
  ],
};

const login = { characterId: 1, createdAt: OBSERVED };
const initial = {
  session: login as typeof login | null,
  minutes: 10 as 10 | 30,
  revision: undefined as string | undefined,
};
const baseline: KillReportUpdate = {
  status: "live",
  offset: NOW - Date.parse(OBSERVED),
  incomplete: false,
  checkedAt: Date.parse(OBSERVED),
  blockedUntil: null,
  liveKillIds: [],
  read: () => answer,
};

function setUp() {
  const listeners: ((update: KillReportUpdate) => void)[] = [];
  const stop = vi.fn();
  const subscribe = vi.fn<ActivityApi["subscribeKillReports"]>((_session, receive) => {
    listeners.push(receive);
    return stop;
  });
  const recentKills = vi.fn<ActivityApi["recentKills"]>();
  const api: ActivityApi = {
    recentKills,
    systems: vi.fn(),
    systemKills: vi.fn(),
    subscribeKillReports: subscribe,
  };
  const view = renderHook(
    ({ session, minutes, revision }) => useKillReports(session, minutes, revision),
    {
      initialProps: initial,
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(ActivityApiProvider, { api, children }),
    },
  );
  return {
    ...view,
    subscribe,
    recentKills,
    stop,
    listeners,
    receive: (update: KillReportUpdate) => {
      act(() => {
        listeners.at(-1)?.(update);
      });
    },
  };
}

describe("useKillReports", () => {
  it("tells contacts still being read from contacts that could not be", () => {
    const view = setUp();
    const read = () => ({ ...answer, personalized: false });

    view.receive({ ...baseline, read, contactsLoading: () => true });
    expect(view.result.current).toMatchObject({ contactsMissing: true, contactsLoading: true });

    view.receive({ ...baseline, read, contactsLoading: () => false });
    expect(view.result.current).toMatchObject({ contactsMissing: true, contactsLoading: false });
  });

  beforeEach(() => vi.useFakeTimers({ now: NOW }));
  afterEach(() => vi.useRealTimers());

  it("projects standing and clock-corrected reports, without network polling or resubscribing", async () => {
    const h = setUp();
    h.receive(baseline);
    expect(h.result.current.complete).toBe(true);
    expect(h.result.current.reports[0]?.enemies?.count).toBe(1);
    expect(h.result.current.reports[0]?.enemies?.at).toBe(NOW - 120_000);
    const reports = h.result.current.reports;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(h.result.current.reports).toBe(reports);
    h.receive({ ...baseline, liveKillIds: [1001] });
    expect(h.result.current.liveKillLinks).toEqual(new Set(["https://zkillboard.com/kill/1001/"]));
    h.rerender({ ...initial, session: login, minutes: 30 });
    expect(h.result.current.historyFrom).toBe(NOW - 600_000);
    await act(() => vi.advanceTimersByTimeAsync(30 * 60_000));
    expect(h.result.current.reports).toEqual([]);
    expect(h.subscribe).toHaveBeenCalledOnce();
    expect(h.recentKills).not.toHaveBeenCalled();
  });

  it("rebinds the same login's socket on scope or expiry changes and ignores the old subscription", () => {
    const h = setUp();
    h.receive(baseline);
    expect(h.result.current.complete).toBe(true);
    h.rerender({ ...initial, revision: "changed scopes" });
    expect(h.stop).toHaveBeenCalledOnce();
    expect(h.subscribe).toHaveBeenCalledTimes(2);
    expect(h.result.current.loaded).toBe(false);
    act(() => h.listeners[0]?.(baseline));
    expect(h.result.current.loaded).toBe(false);
    h.receive(baseline);
    expect(h.result.current.complete).toBe(true);
  });

  it("keeps stale reports while reconnecting and clears them on expiry", () => {
    const h = setUp();
    h.receive(baseline);
    h.receive({ ...baseline, status: "disconnected", incomplete: true });
    expect(h.result.current).toMatchObject({ complete: false, failed: true, loaded: true });
    expect(h.result.current.reports).toHaveLength(1);
    h.receive({ ...baseline, status: "unauthenticated", read: null });
    expect(h.result.current).toMatchObject({ failed: true, loaded: false, reports: [] });
  });

  it("does not retain the live estimate across a missing/blocked source or a browser-session change", () => {
    const h = setUp();
    const estimateIntelHull = vi
      .fn<NonNullable<KillReportUpdate["estimateIntelHull"]>>()
      .mockReturnValue(null);
    const live = { ...baseline, estimateIntelHull };
    h.receive(live);
    const target = {
      systemId: 30000142,
      characterId: 3,
      sightedAt: Date.parse(OBSERVED),
      reportedHull: { shipTypeId: null, shipGroupId: null, shipName: null },
    };
    h.result.current.estimateIntelHull?.(target);
    expect(estimateIntelHull).toHaveBeenCalledWith(target, NOW);
    h.receive({ ...live, status: "disconnected" });
    expect(h.result.current.estimateIntelHull).toBeUndefined();
    h.receive({ ...live, incomplete: true });
    expect(h.result.current.estimateIntelHull).toBeUndefined();
    h.receive({ ...live, blockedUntil: "2026-12-12T13:00:00Z" });
    expect(h.result.current.estimateIntelHull).toBeUndefined();
    h.receive(live);
    h.rerender({ ...initial, session: { ...login, createdAt: "2026-12-12T13:00:00Z" } });
    expect(h.result.current.estimateIntelHull).toBeUndefined();
    act(() => {
      h.listeners[0]?.(live);
    });
    expect(h.result.current.estimateIntelHull).toBeUndefined();
    h.receive(live);
    expect(h.result.current.estimateIntelHull).toBeDefined();
    h.rerender({ ...initial, session: null });
    expect(h.result.current.estimateIntelHull).toBeUndefined();
  });

  it("retains raw UTC of the newest confirmed loss alongside its corrected display time", () => {
    const h = setUp();
    const occurredAt = "2026-12-12T11:58:00.000Z";
    const podAt = "2026-12-12T11:58:15.000Z";
    const record = {
      killmailId: 1001,
      systemId: 30000142,
      occurredAt,
      victim: { ...pilot(3, occurredAt), ticker: null, standing: "neutral" as const },
      pod: { killmailId: 1002, occurredAt: podAt, totalValue: 1 },
      attackers: { playerCount: 0, friendlyCount: 0, ships: [], pilots: [] },
    };
    h.receive({ ...baseline, read: () => ({ ...answer, records: [record] }) });
    expect(h.result.current.records[0]).toMatchObject({
      lossAtUtc: Date.parse(podAt),
      at: Date.parse(podAt) + baseline.offset,
    });
    h.receive({ ...baseline, read: () => ({ ...answer, records: [{ ...record, pod: null }] }) });
    expect(h.result.current.records[0]).toMatchObject({
      lossAtUtc: Date.parse(occurredAt),
      at: Date.parse(occurredAt) + baseline.offset,
    });
  });

  it("keeps known reports and shows the corrected block deadline", () => {
    const h = setUp();
    h.receive(baseline);
    const limited = {
      ...baseline,
      blockedUntil: "2026-12-12T13:00:00.000Z",
      read: () => ({ ...answer, kills: [] }),
    };
    h.receive(limited);
    expect(h.result.current).toMatchObject({
      complete: false,
      failed: true,
      loaded: true,
      blockedUntil: NOW + 60 * 60_000,
    });
    expect(h.result.current.reports).toHaveLength(1);
  });

  it("says since when the feed has stopped, by the server's clock, until it is confirmed again", async () => {
    const h = setUp();
    h.receive(baseline);
    await act(() => vi.advanceTimersByTimeAsync(14 * 60_000));
    expect(h.result.current.staleSince).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(h.result.current).toMatchObject({ staleSince: Date.parse(OBSERVED), complete: false });

    h.receive({ ...baseline, checkedAt: Date.parse(OBSERVED) + 10 * 60_000 });
    expect(h.result.current).toMatchObject({ staleSince: null, complete: true });
  });

  it("disposes old subscriptions on same-character relogin, logout and unmount", () => {
    const h = setUp();
    h.receive(baseline);
    const renewed = { ...login, createdAt: "2026-12-12T13:00:00.000Z" };
    h.rerender({ ...initial, session: renewed, minutes: 10 });
    expect(h.stop).toHaveBeenCalledOnce();
    act(() => h.listeners[0]?.(baseline));
    expect(h.result.current.reports).toEqual([]);
    h.receive(baseline);
    expect(h.result.current.reports).toHaveLength(1);
    h.rerender({ ...initial, session: null, minutes: 10 });
    expect(h.stop).toHaveBeenCalledTimes(2);
    expect(h.result.current.reports).toEqual([]);
    h.rerender(initial);
    h.unmount();
    expect(h.stop).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});
