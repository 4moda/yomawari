import type { RecentKillsResponse, RecentPilotDto } from "@yomawari/shared/activity";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityApi } from "../../application/activity-api.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { KILL_REPORTS_POLL_MS, useKillReports } from "./use-kill-reports.hook";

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

function setUp(recentKills: ActivityApi["recentKills"]) {
  const api = { recentKills } as ActivityApi;
  return renderHook(({ id }) => useKillReports(id), {
    initialProps: { id: null as number | null },
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(ActivityApiProvider, { api, children }),
  });
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const record = {
  killmailId: 9,
  systemId: 30000142,
  occurredAt: "2026-12-12T11:58:00.000Z",
  pod: null,
  victim: { ...pilot(3, "2026-12-12T11:58:00.000Z"), ticker: null, standing: "friendly" as const },
  attackers: {
    playerCount: 1,
    friendlyCount: 0,
    ships: [{ shipTypeId: 22456, shipGroupId: 541, shipName: "Sabre", count: 1 }],
    pilots: [{ ...pilot(1, "2026-12-12T11:58:00.000Z"), ticker: null }],
  },
};

describe("useKillReports", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for the chosen window, and claims nothing that an answer does not reach", async () => {
    const recentKills = vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "ok", value: answer }),
    );
    const api = { recentKills } as unknown as ActivityApi;
    const { result, rerender } = renderHook(
      ({ minutes }: { minutes: 10 | 30 }) => useKillReports(null, null, minutes),
      {
        initialProps: { minutes: 10 },
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(ActivityApiProvider, { api, children }),
      },
    );
    await wait(0);
    expect(recentKills).toHaveBeenLastCalledWith(10);
    expect(result.current).toMatchObject({ minutes: 10, complete: true, historyFrom: null });

    // The same ten minutes of history do not cover thirty.
    rerender({ minutes: 30 });
    expect(result.current).toMatchObject({ minutes: 30, loaded: false, complete: false });
    await wait(0);
    expect(recentKills).toHaveBeenLastCalledWith(30);
    expect(result.current).toMatchObject({
      complete: false,
      historyFrom: NOW - 10 * 60_000,
    });
  });

  it("keeps each kill, a friend's loss too, until it is too old", async () => {
    const recentKills = vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "error" } as never),
    );
    recentKills.mockResolvedValueOnce({
      kind: "ok",
      value: { ...answer, records: [record], recordsTruncated: true },
    });
    const { result } = setUp(recentKills);
    await wait(0);

    expect(result.current.recordsTruncated).toBe(true);
    expect(result.current.records).toMatchObject([
      {
        killmailId: 9,
        at: NOW - 2 * 60_000,
        victim: { standing: "friendly", link: "https://zkillboard.com/kill/9/" },
        attackers: { count: 1, pilots: [{ characterId: 1 }] },
      },
    ]);
    await wait(9 * 60_000);
    expect(result.current.records).toEqual([]);
  });

  it("ages and drops a ship and its pod by the pod's time", async () => {
    const pod = { killmailId: 10, occurredAt: "2026-12-12T11:59:00.000Z", totalValue: 1 };
    const { result } = setUp(
      vi
        .fn<ActivityApi["recentKills"]>()
        .mockResolvedValueOnce({
          kind: "ok",
          value: { ...answer, records: [{ ...record, pod }] },
        })
        .mockResolvedValue({ kind: "error", code: "unavailable" }),
    );
    await wait(0);

    expect(result.current.records[0]?.at).toBe(NOW - 60_000);
    // The ship is 10 minutes old by now, the pod not yet.
    await wait(8 * 60_000);
    expect(result.current.records).toHaveLength(1);
    await wait(2 * 60_000);
    expect(result.current.records).toEqual([]);
  });

  it("leaves friends out and counts ages on this computer's clock", async () => {
    const { result } = setUp(() => Promise.resolve({ kind: "ok", value: answer }));
    await wait(0);

    expect(result.current.now).toBe(NOW);
    expect(result.current.reports).toMatchObject([
      {
        systemId: 30000142,
        enemies: {
          at: NOW - 2 * 60_000,
          count: 1,
          ships: [{ shipTypeId: 22456, shipName: "Sabre", count: 1 }],
          pilots: [{ characterId: 1, link: "https://zkillboard.com/kill/1001/" }],
        },
        losses: null,
      },
    ]);
  });

  it("keeps the same objects over answers that say the same, however long they took", async () => {
    // The server's clock moves a little less than this one: the answer took longer.
    const later = new Date(Date.parse(OBSERVED) + KILL_REPORTS_POLL_MS - 300).toISOString();
    const recentKills = vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "ok", value: { ...answer, observedAt: later } }),
    );
    recentKills.mockResolvedValueOnce({ kind: "ok", value: answer });
    const { result } = setUp(recentKills);
    await wait(0);
    const first = result.current.reports;

    await wait(KILL_REPORTS_POLL_MS);

    expect(result.current.now).toBe(NOW + KILL_REPORTS_POLL_MS);
    expect(result.current.reports).toBe(first);
  });

  it("stays complete over a login with nothing to report", async () => {
    const { result, rerender } = setUp(() =>
      Promise.resolve({ kind: "ok", value: { ...answer, kills: [] } }),
    );
    await wait(0);

    rerender({ id: 91000001 });
    await wait(0);

    expect(result.current.complete).toBe(true);
  });

  it("is complete only with an answer that covers the whole window and every system", async () => {
    const recentKills = vi.fn<ActivityApi["recentKills"]>();
    const quiet = { ...answer, kills: [] };
    recentKills
      .mockResolvedValueOnce({
        kind: "ok",
        value: { ...quiet, since: "2026-12-12T11:59:00.000Z" }, // warming up
      })
      .mockResolvedValueOnce({ kind: "ok", value: quiet })
      .mockResolvedValueOnce({ kind: "ok", value: { ...quiet, truncated: true } })
      .mockResolvedValueOnce({ kind: "ok", value: quiet })
      .mockResolvedValue({ kind: "error", code: "unavailable" });
    const { result } = setUp(recentKills);

    const seen: boolean[] = [];
    await wait(0);
    for (let i = 0; i < 5; i++) {
      seen.push(result.current.complete);
      await wait(KILL_REPORTS_POLL_MS);
    }

    expect(seen).toEqual([false, true, false, true, false]);
  });

  it("says when a logged-in character's contacts are missing, also with nothing reported", async () => {
    const { result, rerender } = setUp(() =>
      Promise.resolve({ kind: "ok", value: { ...answer, kills: [], personalized: false } }),
    );
    await wait(0);
    expect(result.current.contactsMissing).toBe(false); // logged out

    rerender({ id: 91000001 });
    await wait(0);

    expect(result.current.contactsMissing).toBe(true);
  });

  it("keeps what it knows while asking fails, and lets it age away", async () => {
    const recentKills = vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "error", code: "unavailable" }),
    );
    recentKills.mockResolvedValueOnce({ kind: "ok", value: answer });
    const { result } = setUp(recentKills);
    await wait(0);

    await wait(KILL_REPORTS_POLL_MS);
    expect(result.current.reports).toHaveLength(1);
    expect(recentKills).toHaveBeenCalledTimes(2);

    await wait(20 * 60_000);
    expect(result.current.reports).toEqual([]);
  });

  it("says what is known: loading, failed, warming up, systems left out, friends", async () => {
    const recentKills = vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "error", code: "unavailable" }),
    );
    recentKills
      .mockResolvedValueOnce({ kind: "error", code: "unavailable" })
      .mockResolvedValueOnce({
        kind: "ok",
        value: {
          ...answer,
          since: "2026-12-12T11:55:00.000Z",
          truncated: true,
          personalized: false,
        },
      });
    const { result } = setUp(recentKills);
    expect(result.current).toMatchObject({ loaded: false, failed: false });

    await wait(0);
    expect(result.current).toMatchObject({ loaded: false, failed: true });

    await wait(2 * KILL_REPORTS_POLL_MS);
    const historyFrom = Date.now() - 5 * 60_000;
    const read = { loaded: true, historyFrom, truncated: true, personalized: false };
    expect(result.current).toMatchObject({ ...read, failed: false, contactsMissing: false });

    await wait(KILL_REPORTS_POLL_MS);
    expect(result.current).toMatchObject({ ...read, failed: true });
  });

  it("says until when the server's feed is blocked, until an answer is read again", async () => {
    const recentKills = vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "ok", value: answer }),
    );
    recentKills.mockResolvedValueOnce({
      kind: "error",
      code: "unavailable",
      retryAt: "2026-12-12T13:00:00.000Z",
    });
    const { result } = setUp(recentKills);
    await wait(0);
    expect(result.current.blockedUntil).toBe(Date.parse("2026-12-12T13:00:00Z"));

    await wait(2 * KILL_REPORTS_POLL_MS);
    expect(result.current.blockedUntil).toBeNull();
  });

  it("keeps asking from a hidden tab while its own window is open, on that window's timers", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const recentKills = vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "ok", value: answer }),
    );
    const setTimeoutThere = vi.fn((run: () => void, ms: number) => window.setTimeout(run, ms));
    const own = {
      setTimeout: setTimeoutThere,
      clearTimeout: (id: number | undefined) => {
        window.clearTimeout(id);
      },
    } as unknown as Window;
    const api = { recentKills } as unknown as ActivityApi;
    const { result, rerender } = renderHook(({ to }) => useKillReports(null, to), {
      initialProps: { to: null as Window | null },
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(ActivityApiProvider, { api, children }),
    });
    await wait(5 * KILL_REPORTS_POLL_MS);
    expect(recentKills).not.toHaveBeenCalled();

    rerender({ to: own });
    await wait(KILL_REPORTS_POLL_MS);
    expect(recentKills).toHaveBeenCalledTimes(2);
    expect(setTimeoutThere).toHaveBeenCalled();
    expect(result.current.now).toBe(Date.now());

    rerender({ to: null });
    await wait(5 * KILL_REPORTS_POLL_MS);
    expect(recentKills).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it("shows nothing of another login's answer, and asks again at once", async () => {
    const recentKills = vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "ok", value: answer }),
    );
    const { result, rerender } = setUp(recentKills);
    await wait(0);

    rerender({ id: 91000001 });
    expect(result.current.reports).toEqual([]);
    await wait(0);

    expect(recentKills).toHaveBeenCalledTimes(2);
    expect(result.current.reports).toHaveLength(1);
  });
});
