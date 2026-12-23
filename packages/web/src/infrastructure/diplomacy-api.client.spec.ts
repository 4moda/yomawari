import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import { describe, expect, it, vi } from "vitest";
import { DiplomacyApiClient } from "./diplomacy-api.client";
import {
  LocalStandingClient,
  NEUTRAL_STANDING,
  type ViewerStanding,
} from "./local-standing.client";

/** Only character 200 has a standing. */
function standingsOf(value: ViewerStanding | null) {
  return {
    read: vi.fn((characterId: number) => (characterId === 200 ? value : null)),
    subscribe: () => () => undefined,
    getRevision: () => 0,
  };
}
const hostileContacts: ViewerStanding = {
  characterId: 200,
  affiliation: { corporationId: 98000002, allianceId: null },
  lists: [
    createContactList("character", [{ targetKind: "alliance", targetId: 99000001, standing: -10 }]),
  ],
  personalized: true,
};
const held = {
  formatVersion: 1,
  sovereignties: [
    { systemId: 30004759, allianceId: 99000001, corporationId: null, factionId: null },
  ],
};
const relation = (value: "neutral" | "hostile", personalized: boolean) => ({
  kind: "ok",
  value: { systems: [{ systemId: 30004759, relation: value }], personalized },
});

describe("DiplomacyApiClient", () => {
  it("resolves sovereignty from contacts and reads alliance names", async () => {
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("alliances?"))
        return Promise.resolve(
          Response.json({ alliances: [{ id: 99000001, name: "Alliance", ticker: "AL" }] }),
        );
      return Promise.resolve(
        Response.json({
          formatVersion: 1,
          sovereignties: [
            { systemId: 30004759, allianceId: 99000001, corporationId: null, factionId: null },
            { systemId: 30004760, allianceId: 99000001, corporationId: null, factionId: null },
          ],
        }),
      );
    });
    const client = new DiplomacyApiClient(standingsOf(hostileContacts), fetchFn);
    expect(await client.sovereignty(200)).toEqual({
      kind: "ok",
      value: {
        systems: [
          { systemId: 30004759, relation: "hostile" },
          { systemId: 30004760, relation: "hostile" },
        ],
        personalized: true,
      },
    });
    expect(await client.holder(30004759)).toEqual({
      kind: "ok",
      value: { holder: { allianceId: 99000001, name: "Alliance", ticker: "AL" } },
    });
    // Another system of the same alliance needs no request.
    const requests = fetchFn.mock.calls.length;
    expect(await client.holder(30004760)).toMatchObject({ value: { holder: { ticker: "AL" } } });
    expect(fetchFn).toHaveBeenCalledTimes(requests);
    expect(fetchFn.mock.calls.filter(([url]) => url === "/data/sovereignty.json")).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledWith("/api/v1/alliances?id=99000001");
  });
  it("reads the contacts of a login once, however often the dock opens", async () => {
    const createdAt = "2026-12-19T00:00:00.000Z";
    const fetchFn = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        Response.json(
          url === "/data/sovereignty.json"
            ? held
            : url === "/api/v1/characters/200/contact-lists"
              ? {
                  contactLists: [
                    {
                      source: "character",
                      entries: [{ targetKind: "alliance", targetId: 99000001, standing: -10 }],
                    },
                  ],
                }
              : { corporationId: 98000002, allianceId: null },
        ),
      ),
    );
    const standings = new LocalStandingClient(fetchFn);
    const client = new DiplomacyApiClient(standings, fetchFn);
    const changed = vi.fn();
    client.subscribeToStanding(changed);
    standings.setSession(200, createdAt);

    // Before the connection is verified the relations are neutral.
    expect(await client.sovereignty(200)).toEqual(relation("neutral", false));
    const before = client.getStandingRevision();
    const drop = standings.watchSocket()({
      characterId: 200,
      createdAt,
      key: "test",
      expiresAt: Date.now() + 60_000,
    });
    await vi.waitFor(() => {
      expect(standings.current()).not.toBeNull();
    });
    expect(changed).toHaveBeenCalled();
    expect(client.getStandingRevision()).toBeGreaterThan(before);

    expect(await client.sovereignty(200)).toEqual(relation("hostile", true));
    expect(await client.sovereignty(200)).toEqual(relation("hostile", true));
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      "/data/sovereignty.json",
      "/api/v1/characters/200",
      "/api/v1/characters/200/contact-lists",
    ]);

    drop();
    expect(await client.sovereignty(200)).toEqual(relation("neutral", false));
  });
  it.each([201, null])("does not use the contacts of another character for %s", async (id) => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(held)));
    const client = new DiplomacyApiClient(standingsOf(hostileContacts), fetchFn);
    expect(await client.sovereignty(id)).toEqual(
      relation("neutral", NEUTRAL_STANDING.personalized),
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
  it.each([{ formatVersion: 1 }, { formatVersion: 2, sovereignties: [] }])(
    "reports a file of another shape: %j",
    async (file) => {
      const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(file)));
      expect(await new DiplomacyApiClient(standingsOf(null), fetchFn).holder(30004759)).toEqual({
        kind: "error",
        code: "unavailable",
      });
    },
  );
});
