import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { GetIntelReportsUseCase } from "../../application/intel/get-intel-reports.usecase";
import { IntelController } from "./intel.controller";

const time = new Date("2026-01-02T02:59:00Z");
const report = {
  systemId: toSystemId(30000001),
  gateSystemId: null,
  status: "sighting" as const,
  pilots: [],
  ships: [],
  count: 2,
  notes: [],
};

function setup() {
  const execute = vi.fn<GetIntelReportsUseCase["execute"]>(() =>
    Promise.resolve({
      reports: [{ ...report, time }],
      personalized: true,
      observedAt: new Date("2026-01-02T03:00:00Z"),
    }),
  );
  const useCase = { execute } as unknown as GetIntelReportsUseCase;
  return { controller: new IntelController(useCase), execute };
}

describe("IntelController", () => {
  it("gives the session character's own reports for the window asked, 10 minutes without", async () => {
    const { controller, execute } = setup();

    const body = await controller.reports({}, toCharacterId(7), null);
    await controller.reports({ minutes: "30" }, toCharacterId(7), null);

    expect(body).toEqual({
      reports: [{ ...report, reportedAt: time.toISOString() }],
      personalized: true,
      observedAt: "2026-01-02T03:00:00.000Z",
    });
    expect(execute.mock.calls.map(([owner, , minutes]) => [owner, minutes])).toEqual([
      ["character:7", 10],
      ["character:7", 30],
    ]);
  });

  it("refuses another window", async () => {
    const { controller, execute } = setup();

    const body = await controller.reports({ minutes: "60" }, toCharacterId(7), null);

    expect(body).toMatchObject({ error: { code: "badRequest" } });
    expect(execute).not.toHaveBeenCalled();
  });
});
