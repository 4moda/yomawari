import { describe, expect, it, vi } from "vitest";
import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { GetReferenceDataUseCase } from "./get-reference-data.usecase";

describe("GetReferenceDataUseCase", () => {
  it("uses the viewer's affiliation and applies partial-contact adoption for contact lists", async () => {
    const affiliation = { corporationId: 1, allianceId: 2 };
    const charList = createContactList("character", []);
    const fetchContacts = vi.fn().mockResolvedValue({
      character: { status: "loaded", list: charList },
      corporation: { status: "forbidden" },
      alliance: { status: "notRequested" },
    });
    const usecase = new GetReferenceDataUseCase(
      { resolveCharacterIds: vi.fn(), fetchPilotProfileStrict: vi.fn() },
      { fetchAffiliation: vi.fn().mockResolvedValue(affiliation), fetchContacts },
      { fetchAlliance: vi.fn() },
      { fetchSovereigntyMap: vi.fn() },
    );
    const auth = { characterId: toCharacterId(1), accessToken: "token", scopes: [] };
    await expect(usecase.contactLists(auth)).resolves.toEqual([charList]);
    expect(fetchContacts).toHaveBeenCalledWith({ ...auth, affiliation });
  });

  it("rejects contact lists when personal contacts are forbidden", async () => {
    const usecase = new GetReferenceDataUseCase(
      { resolveCharacterIds: vi.fn(), fetchPilotProfileStrict: vi.fn() },
      {
        fetchAffiliation: vi.fn().mockResolvedValue({ corporationId: 1, allianceId: null }),
        fetchContacts: vi.fn().mockResolvedValue({
          character: { status: "forbidden" },
          corporation: { status: "loaded", list: createContactList("corporation", []) },
          alliance: { status: "notRequested" },
        }),
      },
      { fetchAlliance: vi.fn() },
      { fetchSovereigntyMap: vi.fn() },
    );
    const auth = { characterId: toCharacterId(1), accessToken: "token", scopes: [] };
    await expect(usecase.contactLists(auth)).rejects.toThrow("Personal contacts were forbidden");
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
