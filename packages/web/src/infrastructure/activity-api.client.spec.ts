import { describe, expect, it, vi } from "vitest";
import type { ActivityFile } from "@yomawari/shared/activity";
import { LocalStandingClient } from "./local-standing.client";
import { ActivityApiClient } from "./activity-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const observedAt = "2026-12-09T09:00:00.000Z";

const sample: ActivityFile = {
  formatVersion: 1,
  systemActivities: [
    {
      systemId: 30000142,
      shipJumps: 420,
      shipKills: 2,
      podKills: 1,
      npcKills: 15,
    },
    {
      systemId: 30002813,
      shipJumps: 85,
      shipKills: 4,
      podKills: 2,
      npcKills: 0,
    },
  ],
};

it("reads dock history with passive standing and renews file cookies only on actual 403", async () => {
  const selected = "/killmails/v1/systems/30000142/history.json";
  let historyReads = 0;
  const fetchFn = vi.fn<typeof fetch>((url) => {
    if (url === selected && ++historyReads === 1)
      return Promise.resolve(new Response(null, { status: 403 }));
    if (url === "/api/v1/sessions/current")
      return Promise.resolve(Response.json({ session: null }));
    if (typeof url === "string" && url.startsWith("/killmails/"))
      return Promise.resolve(new Response(null, { status: 404 }));
    throw new Error("Unexpected standing request");
  });
  const client = new ActivityApiClient(fetchFn, new LocalStandingClient(fetchFn));
  expect(await client.systemKills(30000142)).toMatchObject({
    kind: "ok",
    value: { personalized: false, kills: [] },
  });
  expect(await client.systemKills(30000142)).toMatchObject({ kind: "ok" });
  expect(fetchFn.mock.calls.filter(([url]) => url === "/api/v1/sessions/current")).toHaveLength(1);
  expect(
    fetchFn.mock.calls.every(([url]) => typeof url === "string" && !url.includes("/characters/")),
  ).toBe(true);
  expect(historyReads).toBe(3);
});

describe("ActivityApiClient", () => {
  it("loads per-system activity with GET", async () => {
    const fetchFn = answering(200, sample);

    const result = await new ActivityApiClient(fetchFn).systems();

    expect(fetchFn).toHaveBeenCalledWith("/data/activity.json");
    expect(result).toEqual({ kind: "ok", value: sample });
  });

  it("keeps the activity file, but not a failure", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json(sample));
    const client = new ActivityApiClient(fetchFn);

    expect(await client.systems()).toMatchObject({ kind: "error" });
    expect(await client.systems()).toMatchObject({ kind: "ok" });
    expect(await client.systems()).toMatchObject({ kind: "ok" });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("loads the latest file and system history", async () => {
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("sessions/current"))
        return Promise.resolve(Response.json({ session: null }));
      if (url.includes("history.json")) return Promise.resolve(new Response(null, { status: 404 }));
      return Promise.resolve(
        Response.json({
          v: 1,
          names: {},
          tickers: {},
          killmails: [],
          generatedAt: observedAt,
          coverage: {
            since: "2026-12-09T08:00:00.000Z",
            collectingSince: "2026-12-09T08:00:00.000Z",
            caughtUp: true,
            gaps: [],
          },
        }),
      );
    });
    const result = await new ActivityApiClient(fetchFn).systemKills(30000142);
    expect(fetchFn).toHaveBeenCalledWith("/killmails/v1/latest.json");
    expect(fetchFn).toHaveBeenCalledWith("/killmails/v1/systems/30000142/history.json");
    expect(result).toMatchObject({
      kind: "ok",
      value: { kills: [], missing: "older", personalized: false },
    });
  });

  it("reports an unavailable file", async () => {
    const result = await new ActivityApiClient(answering(503, {})).systemKills(30000142);
    expect(result).toEqual({ kind: "error", code: "unavailable" });
  });

  it("accepts an empty systemActivities list", async () => {
    const empty: ActivityFile = { formatVersion: 1, systemActivities: [] };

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
    ["no systemActivities list", 200, {}],
    ["another format version", 200, { formatVersion: 2, systemActivities: [] }],
    [
      "a negative count",
      200,
      {
        formatVersion: 1,
        systemActivities: [
          { systemId: 30000142, shipJumps: -1, shipKills: 0, podKills: 0, npcKills: 0 },
        ],
      },
    ],
    [
      "a non-integer system id",
      200,
      {
        formatVersion: 1,
        systemActivities: [{ systemId: 1.5, shipJumps: 0, shipKills: 0, podKills: 0, npcKills: 0 }],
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

  it("loads recent kills from latest.json with an abort signal", async () => {
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/v1/sessions/current") {
        return Promise.resolve(Response.json({ session: null }));
      }
      if (url === "/killmails/v1/latest.json") {
        return Promise.resolve(
          Response.json({
            v: 1,
            generatedAt: "2026-12-12T12:00:00.000Z",
            names: {},
            tickers: {},
            killmails: [],
            coverage: {
              since: "2026-12-12T11:00:00.000Z",
              collectingSince: "2026-12-12T11:00:00.000Z",
              caughtUp: true,
              blockedUntil: null,
              gaps: [],
            },
          }),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    const client = new ActivityApiClient(fetchFn);

    expect(await client.recentKills(30)).toEqual({
      kind: "ok",
      value: {
        kills: [],
        records: [],
        recordsTruncated: false,
        since: "2026-12-12T11:00:00.000Z",
        truncated: false,
        personalized: false,
        observedAt: "2026-12-12T12:00:00.000Z",
      },
    });
    expect(fetchFn).toHaveBeenCalledWith("/killmails/v1/latest.json", expect.anything());
    // It gives up in time, so that the polling goes on.
    expect(fetchFn.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("passes on coverage.blockedUntil as retryAt", async () => {
    const retryAt = "2026-12-12T13:00:00.000Z";
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/v1/sessions/current") {
        return Promise.resolve(Response.json({ session: null }));
      }
      return Promise.resolve(
        Response.json({
          v: 1,
          generatedAt: "2026-12-12T12:00:00.000Z",
          names: {},
          tickers: {},
          killmails: [],
          coverage: {
            since: "2026-12-12T11:00:00.000Z",
            collectingSince: "2026-12-12T11:00:00.000Z",
            caughtUp: true,
            blockedUntil: retryAt,
            gaps: [],
          },
        }),
      );
    });

    expect(await new ActivityApiClient(fetchFn).recentKills(30)).toStrictEqual({
      kind: "error",
      code: "unavailable",
      retryAt,
    });
  });
});
