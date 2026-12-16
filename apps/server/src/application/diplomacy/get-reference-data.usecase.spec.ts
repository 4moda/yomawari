import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { GetReferenceDataUseCase } from "./get-reference-data.usecase";

describe("GetReferenceDataUseCase", () => {
  it("uses the viewer's affiliation for contact lists", async () => {
    const affiliation = { corporationId: 1, allianceId: null };
    const fetchContacts = vi.fn().mockResolvedValue([]);
    const usecase = new GetReferenceDataUseCase(
      { fetchPilotProfileStrict: vi.fn() },
      { fetchAffiliation: vi.fn().mockResolvedValue(affiliation), fetchContacts },
      { fetchAlliance: vi.fn() },
      { fetchSovereigntyMap: vi.fn() },
    );
    const auth = { characterId: toCharacterId(1), accessToken: "token", scopes: [] };
    await expect(usecase.contactLists(auth)).resolves.toEqual([]);
    expect(fetchContacts).toHaveBeenCalledWith({ ...auth, affiliation });
  });
});
