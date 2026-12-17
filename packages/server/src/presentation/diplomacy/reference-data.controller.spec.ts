import { describe, expect, it, vi } from "vitest";
import { ReferenceDataController } from "./reference-data.controller";
import type { GetReferenceDataUseCase } from "../../application/diplomacy/get-reference-data.usecase";

describe("ReferenceDataController", () => {
  it("distinguishes missing profiles from unavailable data", async () => {
    const profile = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("offline"));
    const controller = new ReferenceDataController({
      profile,
    } as unknown as GetReferenceDataUseCase);
    expect(await controller.profile(1)).toMatchObject({ error: { code: "notFound" } });
    expect(await controller.profile(1)).toMatchObject({ error: { code: "unavailable" } });
  });
  it("validates names and resolves profiles, reporting upstream errors", async () => {
    const profilesByName = vi
      .fn()
      .mockResolvedValueOnce([{ characterId: 7 }])
      .mockRejectedValueOnce(new Error("offline"));
    const controller = new ReferenceDataController({
      profilesByName,
    } as unknown as GetReferenceDataUseCase);
    expect(await controller.profilesByName([])).toMatchObject({ error: { code: "badRequest" } });
    expect(await controller.profilesByName(["Example Pilot"])).toEqual({
      pilotProfiles: [{ characterId: 7 }],
    });
    expect(await controller.profilesByName(["Example Pilot"])).toMatchObject({
      error: { code: "unavailable" },
    });
  });
});
