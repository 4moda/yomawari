import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import { CONTACTS_SOURCE_TOKEN, type ContactsSource } from "./contacts-source.port";
import {
  GET_VIEWER_RELATIONS_USECASE_TOKEN,
  GetViewerRelationsUseCase,
} from "./get-viewer-relations.usecase";

const VIEWER = { characterId: toCharacterId(91000001), accessToken: "secret-token", scopes: [] };
const stranger = { characterId: 1, corporationId: 2, allianceId: 3 };
const corpMate = { characterId: 4, corporationId: 98000001, allianceId: null };
const blue = { characterId: 5, corporationId: 6, allianceId: 99000002 };
const red = { characterId: 7, corporationId: 8, allianceId: 99000003 };
const everyone = [corpMate, blue, red, stranger];

function setUp(fetchContacts: ContactsSource["fetchContacts"]) {
  const fetchAffiliation = vi.fn<ContactsSource["fetchAffiliation"]>(() =>
    Promise.resolve({ corporationId: 98000001, allianceId: null }),
  );
  return {
    useCase: new GetViewerRelationsUseCase({ fetchAffiliation, fetchContacts }),
    fetchAffiliation,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GetViewerRelationsUseCase", () => {
  it("resolves the own corporation and the contacts", async () => {
    const { useCase } = setUp(() =>
      Promise.resolve([
        createContactList("character", [
          { targetKind: "alliance", targetId: 99000002, standing: 5 },
          { targetKind: "alliance", targetId: 99000003, standing: -5 },
        ]),
      ]),
    );

    const relations = await useCase.execute(VIEWER);

    expect(relations.personalized).toBe(true);
    expect(everyone.map((p) => relations.relationOf(p))).toEqual([
      "friendly",
      "friendly",
      "hostile",
      "neutral",
    ]);
  });

  it("takes everyone as neutral without a viewer, asking nothing", async () => {
    const fetchContacts = vi.fn<ContactsSource["fetchContacts"]>();
    const { useCase, fetchAffiliation } = setUp(fetchContacts);

    const relations = await useCase.execute(null);

    expect(relations.personalized).toBe(false);
    expect(relations.relationOf(corpMate)).toBe("neutral");
    expect(fetchAffiliation).not.toHaveBeenCalled();
    expect(fetchContacts).not.toHaveBeenCalled();
  });

  it("keeps the own corporation friendly when only the contacts cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { useCase } = setUp(() => Promise.reject(new Error("ESI answered 502")));

    const relations = await useCase.execute(VIEWER);

    expect(relations.personalized).toBe(false);
    expect([corpMate, blue].map((p) => relations.relationOf(p))).toEqual(["friendly", "neutral"]);
    expect(warn).toHaveBeenCalledWith(
      "Could not load diplomacy contacts for character 91000001: ESI answered 502",
    );
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(CONTACTS_SOURCE_TOKEN, {
      useValue: {
        fetchAffiliation: () => Promise.resolve({ corporationId: null, allianceId: null }),
        fetchContacts: () => Promise.resolve([]),
      },
    });
    container.register(GET_VIEWER_RELATIONS_USECASE_TOKEN, { useClass: GetViewerRelationsUseCase });

    expect(container.resolve(GET_VIEWER_RELATIONS_USECASE_TOKEN)).toBeInstanceOf(
      GetViewerRelationsUseCase,
    );
  });
});
