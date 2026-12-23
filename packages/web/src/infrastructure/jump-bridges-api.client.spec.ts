import { describe, expect, it, vi } from "vitest";
import type { JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import { JumpBridgesApiClient } from "./jump-bridges-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const jita = 30000142;
const perimeter = 30000144;
const sample: JumpBridgesResponse = {
  bridges: [{ from: jita, to: perimeter, kind: "jumpBridge" }],
};

describe("JumpBridgesApiClient", () => {
  it("loads the user's jump bridges with GET", async () => {
    const fetchFn = answering(200, sample);

    const result = await new JumpBridgesApiClient(fetchFn).get(90000001);

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/characters/90000001/jump-bridges");
    expect(result).toEqual({ kind: "ok", value: sample });
  });

  it("accepts an empty list", async () => {
    expect(await new JumpBridgesApiClient(answering(200, { bridges: [] })).get(90000001)).toEqual({
      kind: "ok",
      value: { bridges: [] },
    });
  });

  it("keeps whether a sync is due", async () => {
    const body = { ...sample, syncDue: true };
    expect(await new JumpBridgesApiClient(answering(200, body)).get(90000001)).toEqual({
      kind: "ok",
      value: body,
    });
  });

  it.each([
    ["unauthorized", 401, "unauthorized", "Login required"],
    ["internal", 500, "internal", "Oops"],
  ] as const)("returns the %s error code from an error body", async (_name, status, code, msg) => {
    const fetchFn = answering(status, { error: { code, message: msg } });

    expect(await new JumpBridgesApiClient(fetchFn).get(90000001)).toEqual({ kind: "error", code });
  });

  it.each([
    ["no bridges list", 200, {}],
    ["a bridge without an end", 200, { bridges: [{ from: jita, kind: "jumpBridge" }] }],
    ["another kind", 200, { bridges: [{ from: jita, to: perimeter, kind: "stargate" }] }],
    ["a non-integer id", 200, { bridges: [{ from: jita, to: 1.5, kind: "jumpBridge" }] }],
    ["a failed status without an error body", 502, sample],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new JumpBridgesApiClient(answering(status, body)).get(90000001)).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request or non-JSON body as internal", async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    const notJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("<html>error</html>", { status: 500 })),
    );

    expect(await new JumpBridgesApiClient(offline).get(90000001)).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new JumpBridgesApiClient(notJson).get(90000001)).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
