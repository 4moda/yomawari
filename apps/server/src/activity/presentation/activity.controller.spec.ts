import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { ACTIVITY_SOURCE_TOKEN, type ActivitySource } from "../application/activity-source.port";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  GetSystemActivityUseCase,
} from "../application/get-system-activity.usecase";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "../application/killmail-source.port";
import { createKillmail } from "../domain/killmail.entity";
import { createSystemActivity } from "../domain/system-activity.value";
import { ACTIVITY_CONTROLLER_TOKEN, ActivityController } from "./activity.controller";

const NOW = new Date("2026-12-08T12:00:00Z");

function makeController(
  activitySource: ActivitySource = {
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
      ]),
  },
  killmailSource: KillmailSource = {
    fetchRecentKills: () =>
      Promise.resolve([
        createKillmail({
          id: 1001,
          occurredAt: new Date("2026-12-08T11:45:00Z"),
          systemId: 30004759,
          victim: {
            characterId: null,
            corporationId: null,
            allianceId: null,
            shipTypeId: null,
            shipGroupId: null,
          },
          attackers: [],
          totalValue: 1000,
        }),
      ]),
  },
) {
  return new ActivityController(
    new GetSystemActivityUseCase(activitySource, killmailSource, () => NOW),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ActivityController", () => {
  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(ACTIVITY_SOURCE_TOKEN, {
      useValue: { fetchSystemActivity: () => Promise.resolve([]) },
    });
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: { fetchRecentKills: () => Promise.resolve([]) },
    });
    container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, {
      useClass: GetSystemActivityUseCase,
    });
    container.register(ACTIVITY_CONTROLLER_TOKEN, { useClass: ActivityController });

    expect(container.resolve(ACTIVITY_CONTROLLER_TOKEN)).toBeInstanceOf(ActivityController);
  });

  it("returns merged system activity DTOs with UTC ISO 8601 observedAt", async () => {
    const controller = makeController();

    expect(await controller.systems()).toEqual({
      systems: [
        {
          systemId: 30004759,
          shipJumps: 120,
          shipKills: 3,
          podKills: 1,
          npcKills: 45,
          recentKills: 1,
        },
      ],
      observedAt: "2026-12-08T12:00:00.000Z",
    });
  });

  it("returns 503 unavailable when the ESI activity source fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controller = makeController({
      fetchSystemActivity: () => Promise.reject(new Error("ESI answered 503")),
    });

    expect(await controller.systems()).toEqual({
      error: {
        code: "unavailable",
        message: "System activity data is temporarily unavailable",
      },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(" ")).toContain("ESI answered 503");
  });
});
