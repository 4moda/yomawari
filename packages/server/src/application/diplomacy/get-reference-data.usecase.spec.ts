import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { GetReferenceDataUseCase } from "./get-reference-data.usecase";

describe("GetReferenceDataUseCase", () => {
  it("uses the viewer's affiliation for contact lists", async () => {
    const affiliation = { corporationId: 1, allianceId: null };
    const fetchContacts = vi.fn().mockResolvedValue([]);
    const usecase = new GetReferenceDataUseCase(
      { resolveCharacterIds: vi.fn(), fetchPilotProfileStrict: vi.fn() },
      { fetchAffiliation: vi.fn().mockResolvedValue(affiliation), fetchContacts },
      { fetchAlliance: vi.fn() },
      { fetchSovereigntyMap: vi.fn() },
    );
    const auth = { characterId: toCharacterId(1), accessToken: "token", scopes: [] };
    await expect(usecase.contactLists(auth)).resolves.toEqual([]);
    expect(fetchContacts).toHaveBeenCalledWith({ ...auth, affiliation });
  });
  it("resolves names strictly and omits missing profiles", async () => {
    const resolveCharacterIds = vi.fn().mockResolvedValue(
      new Map([
        ["alpha", { id: toCharacterId(1), name: "Alpha" }],
        ["beta", { id: toCharacterId(2), name: "Beta" }],
      ]),
    );
    const fetchPilotProfileStrict = vi
      .fn()
      .mockResolvedValueOnce({ characterId: 1 })
      .mockResolvedValueOnce(null);
    const usecase = new GetReferenceDataUseCase(
      { resolveCharacterIds, fetchPilotProfileStrict },
      { fetchAffiliation: vi.fn(), fetchContacts: vi.fn() },
      { fetchAlliance: vi.fn() },
      { fetchSovereigntyMap: vi.fn() },
    );
    await expect(usecase.profilesByName(["Alpha", "Beta"])).resolves.toEqual([{ characterId: 1 }]);
    expect(resolveCharacterIds).toHaveBeenCalledWith(["Alpha", "Beta"], true);
  });
});
