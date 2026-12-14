import { describe, expect, it, vi } from "vitest";
import type { SovereigntyRelationsResponse } from "@yomawari/shared/diplomacy";
import { DiplomacyApiClient } from "./diplomacy-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const sample: SovereigntyRelationsResponse = {
  systems: [
    { systemId: 30004759, relation: "friendly" },
    { systemId: 30004760, relation: "hostile" },
    { systemId: 30004761, relation: "neutral" },
  ],
  personalized: true,
};

describe("DiplomacyApiClient", () => {
  it("loads sovereignty standing relations with GET", async () => {
    const fetchFn = answering(200, sample);

    const result = await new DiplomacyApiClient(fetchFn).sovereignty();

    expect(fetchFn).toHaveBeenCalledWith("/api/diplomacy/sovereignty");
    expect(result).toEqual({ kind: "ok", value: sample });
  });

  it("loads the holder of one system", async () => {
    const value = { holder: { allianceId: 99000001, name: "Some Alliance", ticker: "SOME" } };
    const fetchFn = answering(200, value);

    expect(await new DiplomacyApiClient(fetchFn).holder(30004759)).toEqual({ kind: "ok", value });
    expect(fetchFn).toHaveBeenCalledWith("/api/diplomacy/sovereignty/holder?systemId=30004759");
  });

  it("accepts an empty unpersonalized response", async () => {
    const empty: SovereigntyRelationsResponse = { systems: [], personalized: false };

    expect(await new DiplomacyApiClient(answering(200, empty)).sovereignty()).toEqual({
      kind: "ok",
      value: empty,
    });
  });

  it.each([
    ["unavailable", 503, "unavailable", "ESI unreachable"],
    ["internal", 500, "internal", "Oops"],
  ] as const)("returns the %s error code from an error body", async (_name, status, code, msg) => {
    const fetchFn = answering(status, { error: { code, message: msg } });

    expect(await new DiplomacyApiClient(fetchFn).sovereignty()).toEqual({ kind: "error", code });
  });

  it.each([
    ["no systems list", 200, { personalized: false }],
    ["missing personalized flag", 200, { systems: [] }],
    [
      "an unknown relation",
      200,
      { systems: [{ systemId: 30004759, relation: "ally" }], personalized: true },
    ],
    [
      "a non-integer system id",
      200,
      { systems: [{ systemId: 1.5, relation: "friendly" }], personalized: true },
    ],
    ["a failed status without an error body", 502, sample],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new DiplomacyApiClient(answering(status, body)).sovereignty()).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request or non-JSON body as internal", async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    const notJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("<html>error</html>", { status: 500 })),
    );

    expect(await new DiplomacyApiClient(offline).sovereignty()).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new DiplomacyApiClient(notJson).sovereignty()).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
