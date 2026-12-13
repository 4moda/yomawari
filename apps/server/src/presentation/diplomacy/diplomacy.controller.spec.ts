import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import {
  CONTACTS_SOURCE_TOKEN,
  type ContactsSource,
} from "../../application/diplomacy/contacts-source.port";
import {
  GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN,
  GetSovereigntyRelationsUseCase,
  type SovereigntyViewerAuth,
} from "../../application/diplomacy/get-sovereignty-relations.usecase";
import {
  SOVEREIGNTY_SOURCE_TOKEN,
  type SovereigntySource,
} from "../../application/diplomacy/sovereignty-source.port";
import { createContactList } from "../../domain/diplomacy/contact-list.entity";
import { createSovereignty } from "../../domain/diplomacy/sovereignty.entity";
import { DIPLOMACY_CONTROLLER_TOKEN, DiplomacyController } from "./diplomacy.controller";

const VIEWER: SovereigntyViewerAuth = {
  characterId: toCharacterId(90000001),
  accessToken: "secret-token-never-logged",
  scopes: ["esi-characters.read_contacts.v1"],
};

const SOVEREIGNTY = [
  createSovereignty({
    systemId: 30004759,
    allianceId: 99000002,
    corporationId: null,
    factionId: null,
  }),
  createSovereignty({
    systemId: 30001000,
    allianceId: 99000001,
    corporationId: null,
    factionId: null,
  }),
];

function makeController(
  sovereigntySource: SovereigntySource = {
    fetchSovereigntyMap: () => Promise.resolve(SOVEREIGNTY),
  },
  contactsSource: ContactsSource = {
    fetchAffiliation: () => Promise.resolve({ corporationId: 98000001, allianceId: 99000001 }),
    fetchContacts: () =>
      Promise.resolve([
        createContactList("character", [
          { targetKind: "alliance", targetId: 99000002, standing: -5 },
        ]),
      ]),
  },
) {
  return new DiplomacyController(
    new GetSovereigntyRelationsUseCase(sovereigntySource, contactsSource),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DiplomacyController", () => {
  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(SOVEREIGNTY_SOURCE_TOKEN, {
      useValue: { fetchSovereigntyMap: () => Promise.resolve([]) },
    });
    container.register(CONTACTS_SOURCE_TOKEN, {
      useValue: {
        fetchAffiliation: () => Promise.resolve({ corporationId: null, allianceId: null }),
        fetchContacts: () => Promise.resolve([]),
      },
    });
    container.register(GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN, {
      useClass: GetSovereigntyRelationsUseCase,
    });
    container.register(DIPLOMACY_CONTROLLER_TOKEN, { useClass: DiplomacyController });

    expect(container.resolve(DIPLOMACY_CONTROLLER_TOKEN)).toBeInstanceOf(DiplomacyController);
  });

  it("returns neutral sovereignty relations when unauthenticated", async () => {
    const controller = makeController();

    expect(await controller.sovereignty(null)).toEqual({
      systems: [
        { systemId: 30001000, relation: "neutral" },
        { systemId: 30004759, relation: "neutral" },
      ],
      personalized: false,
    });
  });

  it("returns personalized sovereignty relations when authenticated", async () => {
    const controller = makeController();

    expect(await controller.sovereignty(VIEWER)).toEqual({
      systems: [
        { systemId: 30001000, relation: "friendly" },
        { systemId: 30004759, relation: "hostile" },
      ],
      personalized: true,
    });
  });

  it("returns 503 unavailable without logging secrets when sovereignty loading fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controller = makeController({
      fetchSovereigntyMap: () => Promise.reject(new Error("ESI answered 502")),
    });

    expect(await controller.sovereignty(VIEWER)).toEqual({
      error: {
        code: "unavailable",
        message: "Sovereignty data is temporarily unavailable",
      },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("ESI answered 502");
    expect(logged).not.toContain(VIEWER.accessToken);
  });
});
