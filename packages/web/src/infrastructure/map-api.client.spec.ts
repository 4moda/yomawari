import { SYSTEM_SEARCH_MAX_RESULTS, type SystemSearchResponseSystem } from "@yomawari/shared/map";
import { describe, expect, it, vi } from "vitest";
import { MapApiClient } from "./map-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const jita: SystemSearchResponseSystem = {
  id: 1,
  name: "Jita",
  securityStatus: 0.9,
  securityBand: "high",
};

describe("MapApiClient", () => {
  it("searches systems by name with the text in the query", async () => {
    const body = { systemMatches: [jita] };
    const fetchFn = answering(200, body);

    const result = await new MapApiClient(fetchFn).searchSystems("ji ta&x");

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/systems?name=ji+ta%26x");
    expect(result).toEqual({ kind: "ok", value: body });
  });

  it("accepts an empty systemMatches list", async () => {
    const body = { systemMatches: [] };
    const fetchFn = answering(200, body);

    expect(await new MapApiClient(fetchFn).searchSystems("zz")).toEqual({
      kind: "ok",
      value: body,
    });
  });

  it("gives the code of an error body", async () => {
    const fetchFn = answering(400, { error: { code: "badRequest", message: "Bad query" } });

    expect(await new MapApiClient(fetchFn).searchSystems("ji")).toEqual({
      kind: "error",
      code: "badRequest",
    });
  });

  it.each([
    ["a missing systemMatches field", 200, {}],
    ["a non-array systemMatches field", 200, { systemMatches: "Jita" }],
    ["a string id", 200, { systemMatches: [{ ...jita, id: "1" }] }],
    ["a non-integer id", 200, { systemMatches: [{ ...jita, id: 1.5 }] }],
    [
      "a missing name",
      200,
      { systemMatches: [{ id: 1, securityStatus: 0.9, securityBand: "high" }] },
    ],
    ["a securityStatus above 1", 200, { systemMatches: [{ ...jita, securityStatus: 1.1 }] }],
    ["a securityStatus below -1", 200, { systemMatches: [{ ...jita, securityStatus: -1.1 }] }],
    ["an unknown securityBand", 200, { systemMatches: [{ ...jita, securityBand: "pochven" }] }],
    [
      "more than SYSTEM_SEARCH_MAX_RESULTS matches",
      200,
      {
        systemMatches: Array.from({ length: SYSTEM_SEARCH_MAX_RESULTS + 1 }, (_, i) => ({
          ...jita,
          id: i + 1,
        })),
      },
    ],
    ["a failed status without an error body", 502, { bad: "gateway" }],
    ["a failed status with a valid-shaped body", 502, { systemMatches: [] }],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new MapApiClient(answering(status, body)).searchSystems("ji")).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request or broken JSON body as internal", async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    const brokenJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{broken", { status: 200 })),
    );
    const notJson = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("<html>error</html>", { status: 500 })),
    );

    expect(await new MapApiClient(offline).searchSystems("ji")).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new MapApiClient(brokenJson).searchSystems("ji")).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await new MapApiClient(notJson).searchSystems("ji")).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
