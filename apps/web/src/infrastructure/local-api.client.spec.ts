import { describe, expect, it, vi } from "vitest";
import type { LocalAnalyzeResponse } from "@yomawari/shared/local";
import { LocalApiClient } from "./local-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const sample: LocalAnalyzeResponse = {
  verdict: "leave",
  reasons: ["hostilePresent", "hunterPresent"],
  pilots: [
    {
      name: "Pilot Alpha",
      characterId: 91000010,
      corporationId: 98000010,
      allianceId: 99000010,
      corporationName: null,
      allianceName: null,
      ticker: null,
      securityStatus: -4.2,
      birthday: "2018-04-12T00:00:00.000Z",
      isNpcCorp: false,
      kills: 210,
      losses: 15,
      recentKillCount72h: 4,
      relation: "hostile",
      classification: "hunter",
      reasons: ["hostileStanding", "lowSecurityStatus", "highKillRatio", "recentKills"],
    },
    {
      name: "Pilot Bravo",
      characterId: null,
      corporationId: null,
      allianceId: null,
      corporationName: null,
      allianceName: null,
      ticker: null,
      securityStatus: null,
      birthday: null,
      isNpcCorp: null,
      kills: null,
      losses: null,
      recentKillCount72h: null,
      relation: "neutral",
      classification: "unknown",
      reasons: [],
    },
  ],
  gangs: [],
  personalized: true,
  analyzedAt: "2026-12-09T09:15:00.000Z",
};

describe("LocalApiClient", () => {
  it("posts the pasted text to /api/local/analyze and returns the validated assessment", async () => {
    const fetchFn = answering(200, sample);

    const result = await new LocalApiClient(fetchFn).analyze("Pilot Alpha\nPilot Bravo");

    expect(fetchFn).toHaveBeenCalledWith("/api/local/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Pilot Alpha\nPilot Bravo" }),
    });
    expect(result).toEqual({ kind: "ok", value: sample });
  });

  it("accepts a safe empty snapshot", async () => {
    const empty: LocalAnalyzeResponse = {
      verdict: "safe",
      reasons: [],
      pilots: [],
      gangs: [],
      personalized: false,
      analyzedAt: "2026-12-09T09:15:00.000Z",
    };

    expect(await new LocalApiClient(answering(200, empty)).analyze("")).toEqual({
      kind: "ok",
      value: empty,
    });
  });

  it.each([
    ["badRequest", 400, "badRequest", "Too many pilots"],
    ["internal", 500, "internal", "Oops"],
  ] as const)("returns the %s error code from an error body", async (_name, status, code, msg) => {
    const fetchFn = answering(status, { error: { code, message: msg } });

    expect(await new LocalApiClient(fetchFn).analyze("Pilot Alpha")).toEqual({
      kind: "error",
      code,
    });
  });

  it.each([
    ["unknown verdict", 200, { ...sample, verdict: "run" }],
    ["missing pilots list", 200, { verdict: "safe", reasons: [], personalized: false }],
    [
      "unknown classification",
      200,
      {
        ...sample,
        pilots: [{ ...sample.pilots[0], classification: "ganker" }],
      },
    ],
    [
      "negative kills",
      200,
      {
        ...sample,
        pilots: [{ ...sample.pilots[0], kills: -1 }],
      },
    ],
    ["a failed status without an error body", 502, sample],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new LocalApiClient(answering(status, body)).analyze("Pilot Alpha")).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request or non-JSON body as internal", async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    const notJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("<html>error</html>", { status: 500 })),
    );

    expect(await new LocalApiClient(offline).analyze("Pilot Alpha")).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new LocalApiClient(notJson).analyze("Pilot Alpha")).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
