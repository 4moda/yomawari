import { describe, expect, it, vi } from "vitest";
import type { GangsResponse } from "@yomawari/shared/threat";
import { ThreatApiClient } from "./threat-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const sample: GangsResponse = {
  gangs: [
    {
      id: "gang-1",
      memberCount: 6,
      memberIds: [101, 102, 103, 104, 105, 106],
      lastSystemId: 30002813,
      lastSystemName: "Tama",
      lastSeenAt: "2026-12-09T09:30:00.000Z",
      lastSource: "killmail",
      capabilities: ["interdictor", "cyno"],
      confidence: 0.9,
      sightings: [
        {
          systemId: 30002813,
          systemName: "Tama",
          observedAt: "2026-12-09T09:30:00.000Z",
          source: "killmail",
        },
      ],
    },
  ],
  observedAt: "2026-12-09T09:35:00.000Z",
};

describe("ThreatApiClient", () => {
  it("loads active gangs with GET", async () => {
    const fetchFn = answering(200, sample);

    const result = await new ThreatApiClient(fetchFn).gangs();

    expect(fetchFn).toHaveBeenCalledWith("/api/threats/gangs");
    expect(result).toEqual({ kind: "ok", value: sample });
  });

  it("accepts an empty gangs list", async () => {
    const empty: GangsResponse = { gangs: [], observedAt: "2026-12-09T09:35:00.000Z" };

    expect(await new ThreatApiClient(answering(200, empty)).gangs()).toEqual({
      kind: "ok",
      value: empty,
    });
  });

  it.each([
    ["unavailable", 503, "unavailable", "Upstream unreachable"],
    ["internal", 500, "internal", "Oops"],
  ] as const)("returns the %s error code from an error body", async (_name, status, code, msg) => {
    const fetchFn = answering(status, { error: { code, message: msg } });

    expect(await new ThreatApiClient(fetchFn).gangs()).toEqual({ kind: "error", code });
  });

  it.each([
    ["missing gangs list", 200, { observedAt: "2026-12-09T09:35:00.000Z" }],
    ["missing observedAt", 200, { gangs: [] }],
    [
      "unknown capability",
      200,
      { ...sample, gangs: [{ ...sample.gangs[0], capabilities: ["superweapon"] }] },
    ],
    [
      "confidence out of range",
      200,
      { ...sample, gangs: [{ ...sample.gangs[0], confidence: 1.5 }] },
    ],
    ["a failed status without an error body", 502, sample],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new ThreatApiClient(answering(status, body)).gangs()).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request or non-JSON body as internal", async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    const notJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("<html>error</html>", { status: 500 })),
    );

    expect(await new ThreatApiClient(offline).gangs()).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new ThreatApiClient(notJson).gangs()).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
