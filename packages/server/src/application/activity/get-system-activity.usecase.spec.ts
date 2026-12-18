import { describe, expect, it } from "vitest";
import { Container } from "../../di/container";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { createSystemActivity } from "@yomawari/shared/domain/activity/system-activity.value";
import { ACTIVITY_SOURCE_TOKEN, type ActivitySource } from "./activity-source.port";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  GetSystemActivityUseCase,
} from "./get-system-activity.usecase";

const NOW = new Date("2026-12-08T12:00:00Z");

describe("GetSystemActivityUseCase", () => {
  it("aggregates ESI activity per system, drops all-zero rows, and sorts by systemId ascending", async () => {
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

    const useCase = new GetSystemActivityUseCase(activitySource);
    const result = await useCase.execute();

    expect(result).toEqual({
      systemActivities: [
        {
          systemId: toSystemId(30000142),
          shipJumps: 900,
          shipKills: 0,
          podKills: 0,
          npcKills: 10,
          observedAt: NOW,
        },
        {
          systemId: toSystemId(30004759),
          shipJumps: 120,
          shipKills: 3,
          podKills: 1,
          npcKills: 45,
          observedAt: NOW,
        },
      ],
    });
  });

  it("propagates errors when the ESI activity source fails", async () => {
    const activitySource: ActivitySource = {
      fetchSystemActivity: () => Promise.reject(new Error("ESI answered 502")),
    };

    const useCase = new GetSystemActivityUseCase(activitySource);

    await expect(useCase.execute()).rejects.toThrow("ESI answered 502");
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(ACTIVITY_SOURCE_TOKEN, {
      useValue: { fetchSystemActivity: () => Promise.resolve([]) },
    });
    container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, {
      useClass: GetSystemActivityUseCase,
    });

    expect(container.resolve(GET_SYSTEM_ACTIVITY_USECASE_TOKEN)).toBeInstanceOf(
      GetSystemActivityUseCase,
    );
  });
});
