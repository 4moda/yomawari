import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { createKillmail } from "@yomawari/domain/activity/killmail.entity";
import { createSystemActivity } from "@yomawari/domain/activity/system-activity.value";
import { ACTIVITY_SOURCE_TOKEN, type ActivitySource } from "./activity-source.port";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  GetSystemActivityUseCase,
  RECENT_KILLS_WINDOW_MS,
} from "./get-system-activity.usecase";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";

const NOW = new Date("2026-12-08T12:00:00Z");
const EMPTY_PARTICIPANT = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

function makeKill(id: number, systemId: number, occurredAt: Date) {
  return createKillmail({
    id,
    occurredAt,
    systemId,
    victim: EMPTY_PARTICIPANT,
    attackers: [],
    totalValue: 1000,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GetSystemActivityUseCase", () => {
  it("merges ESI activity and recent killmails per system, drops all-zero rows, and sorts by systemId ascending", async () => {
    const fetchRecentKills = vi.fn<KillmailSource["fetchRecentKills"]>(() =>
      Promise.resolve([
        makeKill(1, 30004759, new Date("2026-12-08T11:30:00Z")),
        makeKill(2, 30004759, new Date("2026-12-08T11:55:00Z")),
        makeKill(3, 30000145, new Date("2026-12-08T11:10:00Z")),
        // Older than the 1-hour window -> excluded defensively.
        makeKill(4, 30000145, new Date("2026-12-08T10:59:59Z")),
      ]),
    );
    const activitySource: ActivitySource = {
      fetchSystemActivity: () =>
        Promise.resolve([
          createSystemActivity({
            systemId: 30004759,
            shipJumps: 120,
            shipKills: 3,
            podKills: 1,
            npcKills: 45,
            observedAt: NOW,
          }),
          createSystemActivity({
            systemId: 30000142,
            shipJumps: 900,
            shipKills: 0,
            podKills: 0,
            npcKills: 10,
            observedAt: NOW,
          }),
          // All-zero entry -> omitted from result.
          createSystemActivity({
            systemId: 30000144,
            shipJumps: 0,
            shipKills: 0,
            podKills: 0,
            npcKills: 0,
            observedAt: NOW,
          }),
        ]),
    };

    // The source has more than the hour asked for.
    const historySince = () => new Date("2026-12-08T10:00:00Z");
    const useCase = new GetSystemActivityUseCase(
      activitySource,
      { fetchRecentKills, historySince, blockedUntil: () => null },
      () => NOW,
    );
    const result = await useCase.execute();

    expect(fetchRecentKills).toHaveBeenCalledWith(new Date(NOW.getTime() - RECENT_KILLS_WINDOW_MS));
    expect(result).toEqual({
      systems: [
        {
          systemId: toSystemId(30000142),
          shipJumps: 900,
          shipKills: 0,
          podKills: 0,
          npcKills: 10,
          recentKills: 0,
        },
        {
          systemId: toSystemId(30000145),
          shipJumps: 0,
          shipKills: 0,
          podKills: 0,
          npcKills: 0,
          recentKills: 1,
        },
        {
          systemId: toSystemId(30004759),
          shipJumps: 120,
          shipKills: 3,
          podKills: 1,
          npcKills: 45,
          recentKills: 2,
        },
      ],
      observedAt: NOW,
      recentKillsSince: new Date(NOW.getTime() - RECENT_KILLS_WINDOW_MS),
    });
  });

  it("falls back to zero recentKills and logs a warning when the killmail source fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const activitySource: ActivitySource = {
      fetchSystemActivity: () =>
        Promise.resolve([
          createSystemActivity({
            systemId: 30000142,
            shipJumps: 50,
            shipKills: 1,
            podKills: 0,
            npcKills: 2,
            observedAt: NOW,
          }),
        ]),
    };
    const killmailSource: KillmailSource = {
      blockedUntil: () => null,
      historySince: () => null,
      fetchRecentKills: () => Promise.reject(new Error("zKillboard answered 503")),
    };

    const useCase = new GetSystemActivityUseCase(activitySource, killmailSource, () => NOW);
    const result = await useCase.execute();

    expect(result).toEqual({
      systems: [
        {
          systemId: toSystemId(30000142),
          shipJumps: 50,
          shipKills: 1,
          podKills: 0,
          npcKills: 2,
          recentKills: 0,
        },
      ],
      observedAt: NOW,
      recentKillsSince: null,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(" ")).toContain("zKillboard answered 503");
  });

  it("says from when recentKills counts while the source is still filling up", async () => {
    const filledSince = new Date("2026-12-08T11:40:00Z");
    const useCase = new GetSystemActivityUseCase(
      { fetchSystemActivity: () => Promise.resolve([]) },
      {
        fetchRecentKills: () => Promise.resolve([]),
        blockedUntil: () => null,
        historySince: () => filledSince,
      },
      () => NOW,
    );

    expect((await useCase.execute()).recentKillsSince).toEqual(filledSince);
  });

  it("propagates errors when the ESI activity source fails", async () => {
    const activitySource: ActivitySource = {
      fetchSystemActivity: () => Promise.reject(new Error("ESI answered 502")),
    };
    const killmailSource: KillmailSource = {
      blockedUntil: () => null,
      historySince: () => null,
      fetchRecentKills: () => Promise.resolve([]),
    };

    const useCase = new GetSystemActivityUseCase(activitySource, killmailSource, () => NOW);

    await expect(useCase.execute()).rejects.toThrow("ESI answered 502");
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(ACTIVITY_SOURCE_TOKEN, {
      useValue: { fetchSystemActivity: () => Promise.resolve([]) },
    });
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: {
        fetchRecentKills: () => Promise.resolve([]),
        blockedUntil: () => null,
        historySince: () => null,
      },
    });
    container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, {
      useClass: GetSystemActivityUseCase,
    });

    expect(container.resolve(GET_SYSTEM_ACTIVITY_USECASE_TOKEN)).toBeInstanceOf(
      GetSystemActivityUseCase,
    );
  });
});
