import { describe, expect, it, vi } from "vitest";
import { MapApiClient } from "./map-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

describe("MapApiClient", () => {
  it("searches systems by name with the text in the query", async () => {
    const body = {
      systemMatches: [{ id: 1, name: "Jita", securityStatus: 0.9, securityBand: "high" }],
    };
    const fetchFn = answering(200, body);

    const result = await new MapApiClient(fetchFn).searchSystems("ji ta&x");

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/systems?name=ji+ta%26x");
    expect(result).toEqual({ kind: "ok", value: body });
  });

  it("gives the code of an error body", async () => {
    const fetchFn = answering(400, { error: { code: "badRequest", message: "Bad query" } });

    expect(await new MapApiClient(fetchFn).searchSystems("ji")).toEqual({
      kind: "error",
      code: "badRequest",
    });
  });

  it("treats a failed status without an error body as internal", async () => {
    const result = await new MapApiClient(answering(502, { bad: "gateway" })).searchSystems("ji");

    expect(result).toEqual({ kind: "error", code: "internal" });
  });

  it("treats a failed request as internal", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));

    expect(await new MapApiClient(fetchFn).searchSystems("ji")).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
