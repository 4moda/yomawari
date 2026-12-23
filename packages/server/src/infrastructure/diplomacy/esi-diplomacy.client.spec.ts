import { afterEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  CONTACTS_SOURCE_TOKEN,
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  ESI_SCOPE_CORP_CONTACTS,
} from "../../application/diplomacy/contacts-source.port";
import { GetViewerRelationsUseCase } from "../../application/diplomacy/get-viewer-relations.usecase";
import { SOVEREIGNTY_SOURCE_TOKEN } from "../../application/diplomacy/sovereignty-source.port";
import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import { createSovereignty } from "@yomawari/shared/domain/diplomacy/sovereignty.entity";
import { ESI_COMPATIBILITY_DATE, ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";
import {
  ESI_BASE_URL,
  ESI_CONTACTS_MAX_PAGES,
  EsiDiplomacyClient,
  EsiDiplomacyError,
} from "./esi-diplomacy.client";

const BASE_TIME = new Date("2026-12-08T12:00:00Z");
const CHAR_ID = toCharacterId(90000001);

function jsonResponse(
  body: unknown,
  options: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status: options.status ?? 200,
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
  });
}

/** The body of ESI `GET /sovereignty/systems`. */
function systems(...entries: readonly (readonly [number, unknown])[]) {
  return { solar_systems: entries.map(([solar_system_id, claim]) => ({ solar_system_id, claim })) };
}
const held = (alliance_id: number) =>
  [30004759, { alliance: { alliance_id, corporation_id: 98000001 } }] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiDiplomacyClient.fetchSovereigntyMap", () => {
  it("fetches /sovereignty/systems, validates and translates entries, and caches until Expires", async () => {
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
    let now = new Date(BASE_TIME);
    const expires = new Date(BASE_TIME.getTime() + 10 * 60 * 1000).toUTCString();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(systems([30000142, { faction: { faction_id: 500001 } }], held(99000001)), {
          headers: { Expires: expires },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(systems(held(99000002)), {
          headers: { Expires: new Date(BASE_TIME.getTime() + 30 * 60 * 1000).toUTCString() },
        }),
      );
    const client = new EsiDiplomacyClient(fetchFn, () => now);

    const first = await client.fetchSovereigntyMap();
    expect(first).toEqual([
      createSovereignty({
        systemId: toSystemId(30000142),
        allianceId: null,
        corporationId: null,
        factionId: 500001,
      }),
      createSovereignty({
        systemId: toSystemId(30004759),
        allianceId: 99000001,
        corporationId: 98000001,
        factionId: null,
      }),
    ]);

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe("https://esi.evetech.net/sovereignty/systems");
    expect(init?.method).toBe("GET");
    expect(timeoutSpy).toHaveBeenCalledExactlyOnceWith(ESI_TIMEOUT_MS);
    expect(init?.signal).toBe(timeoutController.signal);
    const headers = new Headers(init?.headers);
    expect(headers.get("User-Agent")).toBe(ESI_USER_AGENT);
    expect(headers.get("Accept")).toBe("application/json");
    expect(headers.has("authorization")).toBe(false);
    expect(headers.get("X-Compatibility-Date")).toBe(ESI_COMPATIBILITY_DATE);

    // Before Expires -> cached.
    now = new Date(BASE_TIME.getTime() + 10 * 60 * 1000 - 1);
    expect(await client.fetchSovereigntyMap()).toBe(first);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // At Expires -> refetched.
    now = new Date(BASE_TIME.getTime() + 10 * 60 * 1000);
    const second = await client.fetchSovereigntyMap();
    expect(second).toHaveLength(1);
    expect(second[0]?.allianceId).toBe(99000002);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("falls back to a 1-hour cache when Expires is absent and deduplicates in-flight requests", async () => {
    let now = new Date(BASE_TIME);
    let resolveFetch!: (res: Response) => void;
    const fetchFn = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const client = new EsiDiplomacyClient(fetchFn, () => now);

    const p1 = client.fetchSovereigntyMap();
    const p2 = client.fetchSovereigntyMap();
    resolveFetch(jsonResponse(systems([30000142, { unclaimed: true }])));

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(r1).toBe(r2);

    // Still cached after 59m59s.
    now = new Date(BASE_TIME.getTime() + 60 * 60 * 1000 - 1000);
    expect(await client.fetchSovereigntyMap()).toBe(r1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("does not cache responses with a past Expires header and falls back on an invalid Expires header", async () => {
    let now = new Date(BASE_TIME);
    const pastExpires = new Date(BASE_TIME.getTime() - 60 * 1000).toUTCString();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(systems([30000142, { unclaimed: true }]), {
          headers: { Expires: pastExpires },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(systems([30000142, { unclaimed: true }]), { headers: { Expires: "0" } }),
      )
      .mockResolvedValueOnce(
        jsonResponse(systems(held(99000001)), { headers: { Expires: "not-a-date" } }),
      );
    const client = new EsiDiplomacyClient(fetchFn, () => now);

    await client.fetchSovereigntyMap();
    await client.fetchSovereigntyMap();
    const third = await client.fetchSovereigntyMap();
    expect(fetchFn).toHaveBeenCalledTimes(3);

    // Invalid Expires fell back to 1-hour cache.
    now = new Date(BASE_TIME.getTime() + 59 * 60 * 1000);
    expect(await client.fetchSovereigntyMap()).toBe(third);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("rejects on HTTP error or invalid JSON shape without caching the failure", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "Service unavailable" }, { status: 503 }))
      .mockResolvedValueOnce(jsonResponse(systems([30000142, { renamed: true }])))
      .mockResolvedValueOnce(jsonResponse(systems([30000142, { unclaimed: true }])));
    const client = new EsiDiplomacyClient(fetchFn, () => BASE_TIME);

    await expect(client.fetchSovereigntyMap()).rejects.toThrow(
      new EsiDiplomacyError(
        `ESI answered 503 (Service unavailable) at https://esi.evetech.net/sovereignty/systems`,
        503,
      ),
    );
    await expect(client.fetchSovereigntyMap()).rejects.toThrow(ZodError);
    expect(await client.fetchSovereigntyMap()).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});

describe("EsiDiplomacyClient.fetchAffiliation", () => {
  it("fetches /characters/{id}/, caches until Expires, and deduplicates concurrent requests", async () => {
    let now = new Date(BASE_TIME);
    let resolveFetch!: (res: Response) => void;
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      )
      .mockResolvedValueOnce(jsonResponse({ corporation_id: 98000002 }));
    const client = new EsiDiplomacyClient(fetchFn, () => now);

    const p1 = client.fetchAffiliation(CHAR_ID);
    const p2 = client.fetchAffiliation(CHAR_ID);
    resolveFetch(
      jsonResponse(
        { corporation_id: 98000001, alliance_id: 99000001, name: "Ignored Field" },
        { headers: { Expires: new Date(BASE_TIME.getTime() + 30 * 60 * 1000).toUTCString() } },
      ),
    );

    const [a1, a2] = await Promise.all([p1, p2]);
    expect(a1).toEqual({ corporationId: 98000001, allianceId: 99000001 });
    expect(a2).toBe(a1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${ESI_BASE_URL}/characters/90000001/`);
    expect(new Headers(fetchFn.mock.calls[0]?.[1]?.headers).has("authorization")).toBe(false);

    // After Expires -> refetches and handles missing alliance_id as null.
    now = new Date(BASE_TIME.getTime() + 30 * 60 * 1000);
    expect(await client.fetchAffiliation(CHAR_ID)).toEqual({
      corporationId: 98000002,
      allianceId: null,
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

describe("EsiDiplomacyClient.fetchContacts", () => {
  it("skips all requests when no contact scopes are granted", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = new EsiDiplomacyClient(fetchFn, () => BASE_TIME);

    const result = await client.fetchContacts({
      characterId: CHAR_ID,
      affiliation: { corporationId: 98000001, allianceId: 99000001 },
      accessToken: "tok-1",
      scopes: ["esi-location.read_location.v1"],
    });

    expect(result).toEqual({
      character: { status: "notRequested" },
      corporation: { status: "notRequested" },
      alliance: { status: "notRequested" },
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("fetches only consented sources with non-null affiliation, filters factions, and handles pagination", async () => {
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === `${ESI_BASE_URL}/characters/90000001/contacts/`) {
        return Promise.resolve(
          jsonResponse(
            [
              { contact_id: 1001, contact_type: "character", standing: 5 },
              { contact_id: 500001, contact_type: "faction", standing: -10 },
            ],
            { headers: { "X-Pages": "2" } },
          ),
        );
      }
      if (url === `${ESI_BASE_URL}/characters/90000001/contacts/?page=2`) {
        return Promise.resolve(
          jsonResponse([
            // Duplicate across page boundary is deduplicated safely.
            { contact_id: 1001, contact_type: "character", standing: 5 },
            { contact_id: 99000002, contact_type: "alliance", standing: -10 },
          ]),
        );
      }
      if (url === `${ESI_BASE_URL}/corporations/98000001/contacts/`) {
        return Promise.resolve(
          jsonResponse([{ contact_id: 98000099, contact_type: "corporation", standing: 10 }]),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    const client = new EsiDiplomacyClient(fetchFn, () => BASE_TIME);

    const result = await client.fetchContacts({
      characterId: CHAR_ID,
      affiliation: { corporationId: 98000001, allianceId: null },
      accessToken: "tok-secret",
      scopes: [
        ESI_SCOPE_CHAR_CONTACTS,
        ESI_SCOPE_CORP_CONTACTS,
        ESI_SCOPE_ALLIANCE_CONTACTS, // skipped because allianceId is null
      ],
    });

    expect(result).toEqual({
      character: {
        status: "loaded",
        list: createContactList("character", [
          { targetKind: "character", targetId: 1001, standing: 5 },
          { targetKind: "alliance", targetId: 99000002, standing: -10 },
        ]),
      },
      corporation: {
        status: "loaded",
        list: createContactList("corporation", [
          { targetKind: "corporation", targetId: 98000099, standing: 10 },
        ]),
      },
      alliance: { status: "notRequested" },
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(timeoutSpy).toHaveBeenCalledTimes(3);
    expect(timeoutSpy).toHaveBeenNthCalledWith(1, ESI_TIMEOUT_MS);
    const [, init] = fetchFn.mock.calls[0] ?? [];
    expect(init?.signal).toBe(timeoutController.signal);
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer tok-secret");
    expect(headers.get("User-Agent")).toBe(ESI_USER_AGENT);
  });

  it("logs a warning without leaking the token and marks any source forbidden on 401 or 403", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/characters/")) {
        return Promise.resolve(
          jsonResponse([{ contact_id: 1001, contact_type: "character", standing: 5 }]),
        );
      }
      if (url.includes("/corporations/")) {
        return Promise.resolve(jsonResponse({ error: "Forbidden" }, { status: 403 }));
      }
      if (url.includes("/alliances/")) {
        return Promise.resolve(jsonResponse({ error: "Unauthorized" }, { status: 401 }));
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    const client = new EsiDiplomacyClient(fetchFn, () => BASE_TIME);

    const result = await client.fetchContacts({
      characterId: CHAR_ID,
      affiliation: { corporationId: 98000001, allianceId: 99000001 },
      accessToken: "very-secret-token",
      scopes: [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_CORP_CONTACTS, ESI_SCOPE_ALLIANCE_CONTACTS],
    });

    expect(result).toEqual({
      character: {
        status: "loaded",
        list: createContactList("character", [
          { targetKind: "character", targetId: 1001, standing: 5 },
        ]),
      },
      corporation: { status: "forbidden" },
      alliance: { status: "forbidden" },
    });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls).toEqual([
      [{ event: "esi_contacts_forbidden", source: "corporation", status: 403 }],
      [{ event: "esi_contacts_forbidden", source: "alliance", status: 401 }],
    ]);
    const serialized = JSON.stringify(warn.mock.calls);
    expect(serialized).not.toContain("very-secret-token");
    expect(serialized).not.toContain("98000001");
    expect(serialized).not.toContain("99000001");
  });

  it("marks personal contacts forbidden without caching so a retry can recover", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "Unauthorized" }, { status: 401 }))
      .mockResolvedValueOnce(
        jsonResponse([{ contact_id: 1001, contact_type: "character", standing: 5 }]),
      );
    const client = new EsiDiplomacyClient(fetchFn, () => BASE_TIME);
    const input = {
      characterId: CHAR_ID,
      affiliation: { corporationId: null, allianceId: null },
      accessToken: "tok-1",
      scopes: [ESI_SCOPE_CHAR_CONTACTS],
    };

    expect(await client.fetchContacts(input)).toEqual({
      character: { status: "forbidden" },
      corporation: { status: "notRequested" },
      alliance: { status: "notRequested" },
    });
    expect(await client.fetchContacts(input)).toEqual({
      character: {
        status: "loaded",
        list: createContactList("character", [
          { targetKind: "character", targetId: 1001, standing: 5 },
        ]),
      },
      corporation: { status: "notRequested" },
      alliance: { status: "notRequested" },
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("caps pagination at ESI_CONTACTS_MAX_PAGES", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse([], { headers: { "X-Pages": "999" } })),
    );
    const client = new EsiDiplomacyClient(fetchFn, () => BASE_TIME);

    const result = await client.fetchContacts({
      characterId: CHAR_ID,
      affiliation: { corporationId: null, allianceId: null },
      accessToken: "tok-1",
      scopes: [ESI_SCOPE_CHAR_CONTACTS],
    });

    expect(result).toEqual({
      character: { status: "loaded", list: createContactList("character", []) },
      corporation: { status: "notRequested" },
      alliance: { status: "notRequested" },
    });
    expect(fetchFn).toHaveBeenCalledTimes(ESI_CONTACTS_MAX_PAGES);
  });

  it("caches contacts by (characterId, affiliation, sortedScopes) honoring Expires and deduplicates in-flight calls", async () => {
    let now = new Date(BASE_TIME);
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        jsonResponse([{ contact_id: 1001, contact_type: "character", standing: 5 }], {
          headers: { Expires: new Date(BASE_TIME.getTime() + 2 * 60 * 1000).toUTCString() },
        }),
      ),
    );
    const client = new EsiDiplomacyClient(fetchFn, () => now);
    const affiliation = { corporationId: 98000001, allianceId: null };

    // Concurrent calls with scopes in different orders share one in-flight fetch.
    const [r1, r2] = await Promise.all([
      client.fetchContacts({
        characterId: CHAR_ID,
        affiliation,
        accessToken: "tok-1",
        scopes: [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_CORP_CONTACTS],
      }),
      client.fetchContacts({
        characterId: CHAR_ID,
        affiliation,
        accessToken: "tok-1",
        scopes: [ESI_SCOPE_CORP_CONTACTS, ESI_SCOPE_CHAR_CONTACTS],
      }),
    ]);
    expect(r1).toBe(r2);
    expect(fetchFn).toHaveBeenCalledTimes(2); // 1 char + 1 corp

    // Before 2-minute Expires -> served from cache.
    now = new Date(BASE_TIME.getTime() + 2 * 60 * 1000 - 1);
    expect(
      await client.fetchContacts({
        characterId: CHAR_ID,
        affiliation,
        accessToken: "tok-1",
        scopes: [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_CORP_CONTACTS],
      }),
    ).toBe(r1);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // At 2-minute Expires -> refetches.
    now = new Date(BASE_TIME.getTime() + 2 * 60 * 1000);
    await client.fetchContacts({
      characterId: CHAR_ID,
      affiliation,
      accessToken: "tok-1",
      scopes: [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_CORP_CONTACTS],
    });
    expect(fetchFn).toHaveBeenCalledTimes(4);

    // Changing corporation or alliance affiliation uses a separate cache entry.
    await client.fetchContacts({
      characterId: CHAR_ID,
      affiliation: { corporationId: 98000002, allianceId: 99000002 },
      accessToken: "tok-1",
      scopes: [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_CORP_CONTACTS],
    });
    expect(fetchFn).toHaveBeenCalledTimes(6);
  });

  it("rejects invalid standing values from ESI", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        jsonResponse([{ contact_id: 1001, contact_type: "character", standing: 99 }]),
      ),
    );
    const client = new EsiDiplomacyClient(fetchFn, () => BASE_TIME);

    await expect(
      client.fetchContacts({
        characterId: CHAR_ID,
        affiliation: { corporationId: null, allianceId: null },
        accessToken: "tok-1",
        scopes: [ESI_SCOPE_CHAR_CONTACTS],
      }),
    ).rejects.toThrow(RangeError);
  });

  it("falls back to a 5-minute cache when Expires is absent and resolves through the DI container", async () => {
    let now = new Date(BASE_TIME);
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse([{ contact_id: 1001, contact_type: "character", standing: 5 }])),
    );
    const client = new EsiDiplomacyClient(fetchFn, () => now);
    const input = {
      characterId: CHAR_ID,
      affiliation: { corporationId: null, allianceId: null },
      accessToken: "tok-1",
      scopes: [ESI_SCOPE_CHAR_CONTACTS],
    };

    const first = await client.fetchContacts(input);
    now = new Date(BASE_TIME.getTime() + 5 * 60 * 1000 - 1);
    expect(await client.fetchContacts(input)).toBe(first);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    now = new Date(BASE_TIME.getTime() + 5 * 60 * 1000);
    await client.fetchContacts(input);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    const container = new Container();
    container.register(SOVEREIGNTY_SOURCE_TOKEN, { useClass: EsiDiplomacyClient });
    container.register(CONTACTS_SOURCE_TOKEN, { useClass: EsiDiplomacyClient });
    expect(container.resolve(SOVEREIGNTY_SOURCE_TOKEN)).toBeInstanceOf(EsiDiplomacyClient);
    expect(container.resolve(CONTACTS_SOURCE_TOKEN)).toBeInstanceOf(EsiDiplomacyClient);
  });
});

describe("EsiDiplomacyClient with GetViewerRelationsUseCase", () => {
  const corpMate = { characterId: 4, corporationId: 98000001, allianceId: null };
  const allyMate = { characterId: 5, corporationId: 98000099, allianceId: 99000001 };
  const personalFriend = { characterId: 6, corporationId: 98000002, allianceId: 99000002 };
  const corpHostile = { characterId: 7, corporationId: 98000003, allianceId: 99000003 };
  const targets = [corpMate, allyMate, personalFriend, corpHostile];
  const allScopes = [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_CORP_CONTACTS, ESI_SCOPE_ALLIANCE_CONTACTS];

  function setupUseCase(
    onContactsUrl: (url: string) => Promise<Response>,
  ): GetViewerRelationsUseCase {
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === `${ESI_BASE_URL}/characters/90000001/`) {
        return Promise.resolve(jsonResponse({ corporation_id: 98000001, alliance_id: 99000001 }));
      }
      return onContactsUrl(url);
    });
    return new GetViewerRelationsUseCase(new EsiDiplomacyClient(fetchFn, () => BASE_TIME));
  }

  it("rejects partial contacts and drops personalization on personal 401/403 while keeping affiliation friendly", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const useCase = setupUseCase((url) => {
      if (url.includes("/characters/")) {
        return Promise.resolve(jsonResponse({ error: "Forbidden" }, { status: 403 }));
      }
      if (url.includes("/corporations/")) {
        return Promise.resolve(
          jsonResponse([{ contact_id: 99000003, contact_type: "alliance", standing: -10 }]),
        );
      }
      return Promise.resolve(jsonResponse([]));
    });

    const relations = await useCase.execute({
      characterId: CHAR_ID,
      accessToken: "tok-1",
      scopes: allScopes,
    });

    expect(relations.personalized).toBe(false);
    expect(targets.map((t) => relations.relationOf(t))).toEqual([
      "friendly",
      "friendly",
      "neutral",
      "neutral",
    ]);
  });

  it("personalizes from remaining lists when corp page 2 or alliance returns 401/403", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const useCase = setupUseCase((url) => {
      if (url.includes("/characters/")) {
        return Promise.resolve(
          jsonResponse([{ contact_id: 99000002, contact_type: "alliance", standing: 5 }]),
        );
      }
      if (url === `${ESI_BASE_URL}/corporations/98000001/contacts/`) {
        return Promise.resolve(
          jsonResponse([{ contact_id: 99000003, contact_type: "alliance", standing: -10 }], {
            headers: { "X-Pages": "2" },
          }),
        );
      }
      if (url === `${ESI_BASE_URL}/corporations/98000001/contacts/?page=2`) {
        return Promise.resolve(jsonResponse({ error: "Forbidden" }, { status: 403 }));
      }
      if (url.includes("/alliances/")) {
        return Promise.resolve(jsonResponse({ error: "Unauthorized" }, { status: 401 }));
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    const relations = await useCase.execute({
      characterId: CHAR_ID,
      accessToken: "tok-1",
      scopes: allScopes,
    });

    expect(relations.personalized).toBe(true);
    // Page 1 of corporation contacts is discarded when page 2 fails with 403.
    expect(targets.map((t) => relations.relationOf(t))).toEqual([
      "friendly",
      "friendly",
      "friendly",
      "neutral",
    ]);
  });

  it("personalizes with affiliation friendly when no contact scopes are granted or lists are empty", async () => {
    const noScopes = setupUseCase((url) => Promise.reject(new Error(`Unexpected URL: ${url}`)));
    const emptySuccess = setupUseCase(() => Promise.resolve(jsonResponse([])));

    for (const [useCase, scopes] of [
      [noScopes, []],
      [emptySuccess, allScopes],
    ] as const) {
      const relations = await useCase.execute({
        characterId: CHAR_ID,
        accessToken: "tok-1",
        scopes,
      });
      expect(relations.personalized).toBe(true);
      expect(targets.map((t) => relations.relationOf(t))).toEqual([
        "friendly",
        "friendly",
        "neutral",
        "neutral",
      ]);
    }
  });

  it("drops personalization and keeps affiliation friendly when a page fails with 502", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const useCase = setupUseCase((url) => {
      if (url.includes("/characters/")) {
        return Promise.resolve(
          jsonResponse([{ contact_id: 99000002, contact_type: "alliance", standing: 5 }]),
        );
      }
      if (url === `${ESI_BASE_URL}/corporations/98000001/contacts/`) {
        return Promise.resolve(jsonResponse([], { headers: { "X-Pages": "2" } }));
      }
      if (url === `${ESI_BASE_URL}/corporations/98000001/contacts/?page=2`) {
        return Promise.resolve(jsonResponse({ error: "Bad Gateway" }, { status: 502 }));
      }
      return Promise.resolve(jsonResponse([]));
    });

    const relations = await useCase.execute({
      characterId: CHAR_ID,
      accessToken: "tok-1",
      scopes: allScopes,
    });

    expect(relations.personalized).toBe(false);
    expect(targets.map((t) => relations.relationOf(t))).toEqual([
      "friendly",
      "friendly",
      "neutral",
      "neutral",
    ]);
  });
});
