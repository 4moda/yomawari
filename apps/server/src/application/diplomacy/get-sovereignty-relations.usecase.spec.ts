import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import {
  createContactList,
  type ContactList,
} from "@yomawari/domain/diplomacy/contact-list.entity";
import { createSovereignty, type Sovereignty } from "@yomawari/domain/diplomacy/sovereignty.entity";
import type { ViewerAffiliation } from "@yomawari/domain/diplomacy/standing-resolver.service";
import {
  CONTACTS_SOURCE_TOKEN,
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  type ContactsSource,
} from "./contacts-source.port";
import {
  GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN,
  GetSovereigntyRelationsUseCase,
  type SovereigntyViewerAuth,
} from "./get-sovereignty-relations.usecase";
import { SOVEREIGNTY_SOURCE_TOKEN, type SovereigntySource } from "./sovereignty-source.port";

const VIEWER: SovereigntyViewerAuth = {
  characterId: toCharacterId(90000001),
  accessToken: "secret-access-token",
  scopes: [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_ALLIANCE_CONTACTS],
};

const AFFILIATION: ViewerAffiliation = {
  corporationId: 98000001,
  allianceId: 99000001,
};

const SAMPLE_SOVEREIGNTY: readonly Sovereignty[] = Object.freeze([
  // Unsorted order and includes a system with no holder (must be filtered out).
  createSovereignty({
    systemId: 30004759,
    allianceId: 99000002,
    corporationId: 98000002,
    factionId: null,
  }),
  createSovereignty({
    systemId: 30000142,
    allianceId: null,
    corporationId: null,
    factionId: null,
  }),
  createSovereignty({
    systemId: 30001000,
    allianceId: 99000001,
    corporationId: 98000010,
    factionId: null,
  }),
  createSovereignty({
    systemId: 30002000,
    allianceId: null,
    corporationId: null,
    factionId: 500001,
  }),
  createSovereignty({
    systemId: 30003000,
    allianceId: 99000003,
    corporationId: 98000003,
    factionId: null,
  }),
]);

function makeSources(options?: {
  sovereignty?: () => Promise<readonly Sovereignty[]>;
  affiliation?: () => Promise<ViewerAffiliation>;
  contacts?: () => Promise<readonly ContactList[]>;
}) {
  const fetchSovereigntyMap = vi.fn<SovereigntySource["fetchSovereigntyMap"]>(
    options?.sovereignty ?? (() => Promise.resolve(SAMPLE_SOVEREIGNTY)),
  );
  const fetchAffiliation = vi.fn<ContactsSource["fetchAffiliation"]>(
    options?.affiliation ?? (() => Promise.resolve(AFFILIATION)),
  );
  const fetchContacts = vi.fn<ContactsSource["fetchContacts"]>(
    options?.contacts ??
      (() =>
        Promise.resolve([
          createContactList("character", [
            { targetKind: "alliance", targetId: 99000002, standing: -10 },
          ]),
          createContactList("alliance", [
            { targetKind: "alliance", targetId: 99000003, standing: 5 },
          ]),
        ])),
  );
  return {
    sovereigntySource: { fetchSovereigntyMap },
    contactsSource: { fetchAffiliation, fetchContacts },
    fetchSovereigntyMap,
    fetchAffiliation,
    fetchContacts,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GetSovereigntyRelationsUseCase", () => {
  it("resolves through the DI container via its token", () => {
    const { sovereigntySource, contactsSource } = makeSources();
    const container = new Container();
    container.register(SOVEREIGNTY_SOURCE_TOKEN, { useValue: sovereigntySource });
    container.register(CONTACTS_SOURCE_TOKEN, { useValue: contactsSource });
    container.register(GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN, {
      useClass: GetSovereigntyRelationsUseCase,
    });

    expect(container.resolve(GET_SOVEREIGNTY_RELATIONS_USECASE_TOKEN)).toBeInstanceOf(
      GetSovereigntyRelationsUseCase,
    );
  });

  it("returns held systems sorted by systemId as neutral with personalized: false when unauthenticated", async () => {
    const { sovereigntySource, contactsSource, fetchAffiliation, fetchContacts } = makeSources();
    const useCase = new GetSovereigntyRelationsUseCase(sovereigntySource, contactsSource);

    const result = await useCase.execute(null);

    expect(result).toEqual({
      systems: [
        { systemId: toSystemId(30001000), relation: "neutral" },
        { systemId: toSystemId(30002000), relation: "neutral" },
        { systemId: toSystemId(30003000), relation: "neutral" },
        { systemId: toSystemId(30004759), relation: "neutral" },
      ],
      personalized: false,
    });
    expect(fetchAffiliation).not.toHaveBeenCalled();
    expect(fetchContacts).not.toHaveBeenCalled();
  });

  it("resolves friendly, hostile, and neutral relations and sets personalized: true when authenticated", async () => {
    const { sovereigntySource, contactsSource, fetchAffiliation, fetchContacts } = makeSources();
    const useCase = new GetSovereigntyRelationsUseCase(sovereigntySource, contactsSource);

    const result = await useCase.execute(VIEWER);

    expect(result).toEqual({
      systems: [
        // Own alliance -> friendly
        { systemId: toSystemId(30001000), relation: "friendly" },
        // NPC faction only -> neutral
        { systemId: toSystemId(30002000), relation: "neutral" },
        // Positive alliance contact -> friendly
        { systemId: toSystemId(30003000), relation: "friendly" },
        // Negative personal contact -> hostile
        { systemId: toSystemId(30004759), relation: "hostile" },
      ],
      personalized: true,
    });
    expect(fetchAffiliation).toHaveBeenCalledWith(VIEWER.characterId);
    expect(fetchContacts).toHaveBeenCalledWith({
      characterId: VIEWER.characterId,
      affiliation: AFFILIATION,
      accessToken: VIEWER.accessToken,
      scopes: VIEWER.scopes,
    });
  });

  it("falls back to neutral and personalized: false without logging tokens when affiliation fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { sovereigntySource, contactsSource, fetchContacts } = makeSources({
      affiliation: () => Promise.reject(new Error("ESI answered 503")),
    });
    const useCase = new GetSovereigntyRelationsUseCase(sovereigntySource, contactsSource);

    const result = await useCase.execute(VIEWER);

    expect(result).toEqual({
      systems: [
        { systemId: toSystemId(30001000), relation: "neutral" },
        { systemId: toSystemId(30002000), relation: "neutral" },
        { systemId: toSystemId(30003000), relation: "neutral" },
        { systemId: toSystemId(30004759), relation: "neutral" },
      ],
      personalized: false,
    });
    expect(fetchContacts).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("90000001");
    expect(logged).not.toContain(VIEWER.accessToken);
  });

  it("falls back to neutral and personalized: false without logging tokens when contacts fail", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { sovereigntySource, contactsSource } = makeSources({
      contacts: () => Promise.reject(new Error("ESI answered 401")),
    });
    const useCase = new GetSovereigntyRelationsUseCase(sovereigntySource, contactsSource);

    const result = await useCase.execute(VIEWER);

    expect(result.personalized).toBe(false);
    expect(result.systems.every((s) => s.relation === "neutral")).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("ESI answered 401");
    expect(logged).not.toContain(VIEWER.accessToken);
  });

  it("propagates errors from fetchSovereigntyMap", async () => {
    const { sovereigntySource, contactsSource, fetchAffiliation } = makeSources({
      sovereignty: () => Promise.reject(new Error("ESI sovereignty down")),
    });
    const useCase = new GetSovereigntyRelationsUseCase(sovereigntySource, contactsSource);

    await expect(useCase.execute(VIEWER)).rejects.toThrow("ESI sovereignty down");
    expect(fetchAffiliation).not.toHaveBeenCalled();
  });
});
