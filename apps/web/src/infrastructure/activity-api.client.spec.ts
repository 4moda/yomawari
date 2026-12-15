import { describe, expect, it, vi } from "vitest";
import type { SystemActivityResponse } from "@yomawari/shared/activity";
import { ActivityApiClient } from "./activity-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const sample: SystemActivityResponse = {
  systems: [
    {
      systemId: 30000142,
      shipJumps: 420,
      shipKills: 2,
      podKills: 1,
      npcKills: 15,
      recentKills: 0,
    },
    {
      systemId: 30002813,
      shipJumps: 85,
      shipKills: 4,
      podKills: 2,
      npcKills: 0,
      recentKills: 3,
    },
  ],
  observedAt: "2026-12-09T09:00:00.000Z",
};

describe("ActivityApiClient", () => {
  it("loads per-system activity with GET", async () => {
    const fetchFn = answering(200, sample);

    const result = await new ActivityApiClient(fetchFn).systems();

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/system-activities");
    expect(result).toEqual({ kind: "ok", value: sample });
  });

  it("loads one system's kills with GET", async () => {
    const kills = {
      systemId: 30000142,
      kills: [
        {
          killmailId: 1,
          occurredAt: "2026-12-09T08:00:00.000Z",
          victimShipTypeId: 587,
          victimShipName: "Rifter",
          victimCharacterId: null,
          victimName: null,
          victimCorporationId: 98000001,
          victimCorporationName: null,
          victimAllianceId: 99000001,
          victimAllianceName: null,
          victimTicker: null,
          victimStanding: "friendly",
          attackerShipTypeId: null,
          attackerShipName: null,
          attackerCount: 1,
          totalValue: 1000.5,
          pod: { killmailId: 2, occurredAt: "2026-12-09T08:01:00.000Z", totalValue: 10 },
        },
      ],
      missing: "older",
      personalized: true,
      observedAt: "2026-12-09T09:00:00.000Z",
    };
    const fetchFn = answering(200, kills);

    const result = await new ActivityApiClient(fetchFn).systemKills(30000142);

    expect(fetchFn).toHaveBeenCalledWith(
      "/api/activity/kills?systemId=30000142",
      expect.anything(),
    );
    expect(result).toEqual({ kind: "ok", value: kills });
  });

  it("passes on a kills error and refuses a wrong body", async () => {
    const unavailable = answering(503, { error: { code: "unavailable", message: "down" } });

    expect(await new ActivityApiClient(unavailable).systemKills(30000142)).toEqual({
      kind: "error",
      code: "unavailable",
    });
    expect(await new ActivityApiClient(answering(200, sample)).systemKills(30000142)).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("accepts an empty systems list", async () => {
    const empty: SystemActivityResponse = { systems: [], observedAt: "2026-12-09T09:00:00.000Z" };

    expect(await new ActivityApiClient(answering(200, empty)).systems()).toEqual({
      kind: "ok",
      value: empty,
    });
  });

  it.each([
    ["unavailable", 503, "unavailable", "ESI unreachable"],
    ["internal", 500, "internal", "Oops"],
  ] as const)("returns the %s error code from an error body", async (_name, status, code, msg) => {
    const fetchFn = answering(status, { error: { code, message: msg } });

    expect(await new ActivityApiClient(fetchFn).systems()).toEqual({ kind: "error", code });
  });

  it.each([
    ["no systems list", 200, { observedAt: "2026-12-09T09:00:00.000Z" }],
    ["missing observedAt", 200, { systems: [] }],
    [
      "a negative count",
      200,
      {
        systems: [
          {
            systemId: 30000142,
            shipJumps: -1,
            shipKills: 0,
            podKills: 0,
            npcKills: 0,
            recentKills: 0,
          },
        ],
        observedAt: "2026-12-09T09:00:00.000Z",
      },
    ],
    [
      "a non-integer system id",
      200,
      {
        systems: [
          {
            systemId: 1.5,
            shipJumps: 0,
            shipKills: 0,
            podKills: 0,
            npcKills: 0,
            recentKills: 0,
          },
        ],
        observedAt: "2026-12-09T09:00:00.000Z",
      },
    ],
    ["a failed status without an error body", 502, sample],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new ActivityApiClient(answering(status, body)).systems()).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request or non-JSON body as internal", async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    const notJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("<html>error</html>", { status: 500 })),
    );

    expect(await new ActivityApiClient(offline).systems()).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new ActivityApiClient(notJson).systems()).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("passes on when the server says it will try again", async () => {
    const retryAt = "2026-12-12T13:00:00.000Z";
    const body = { error: { code: "unavailable", message: "blocked", retryAt } };
    const client = new ActivityApiClient(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status: 503 })),
    );

    expect(await client.recentKills(30)).toStrictEqual({
      kind: "error",
      code: "unavailable",
      retryAt,
    });
  });

  it("reads the recent kills and rejects a body of another shape", async () => {
    const who = {
      characterId: 91000001,
      name: "Some Pilot",
      corporationId: 98000001,
      corporationName: null,
      allianceId: null,
      allianceName: null,
      shipTypeId: null,
      shipGroupId: null,
      shipName: null,
    };
    const body = {
      kills: [],
      records: [
        {
          killmailId: 1,
          systemId: 30000142,
          occurredAt: "2026-12-12T11:59:00.000Z",
          pod: null,
          victim: { ...who, ticker: "TICK", standing: "bad" },
          attackers: {
            playerCount: 1,
            friendlyCount: 1,
            ships: [],
            pilots: [{ ...who, ticker: null, friendly: true }],
          },
        },
      ],
      recordsTruncated: false,
      since: "2026-12-12T11:45:00.000Z",
      truncated: false,
      personalized: false,
      observedAt: "2026-12-12T12:00:00.000Z",
    };
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body)));
    const client = new ActivityApiClient(fetchFn);

    expect(await client.recentKills(30)).toEqual({ kind: "ok", value: body });
    expect(fetchFn).toHaveBeenCalledWith(
      "/api/activity/recent-kills?minutes=30",
      expect.anything(),
    );
    // It gives up in time, so that the polling goes on.
    expect(fetchFn.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);

    fetchFn.mockResolvedValueOnce(Response.json({ kills: [{}] }));
    expect(await client.recentKills(30)).toEqual({ kind: "error", code: "internal" });
  });
});
