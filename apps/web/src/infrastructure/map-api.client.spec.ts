import { describe, expect, it, vi } from "vitest";
import { MapApiClient } from "./map-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

describe("MapApiClient", () => {
  it("searches systems by name with the text in the query", async () => {
    const body = { systems: [{ id: 1, name: "Jita", securityStatus: 0.9, securityBand: "high" }] };
    const fetchFn = answering(200, body);

    const result = await new MapApiClient(fetchFn).searchSystems("ji ta&x");

    expect(fetchFn).toHaveBeenCalledWith("/api/systems/search?q=ji+ta%26x");
    expect(result).toEqual({ kind: "ok", value: body });
  });

  it("asks for the neighbourhood of a system", async () => {
    const fetchFn = answering(200, { start: 30000142 });

    const result = await new MapApiClient(fetchFn).neighborhood(30000142, 3);

    expect(fetchFn).toHaveBeenCalledWith("/api/map/neighborhood?system=30000142&jumps=3");
    expect(result).toEqual({ kind: "ok", value: { start: 30000142 } });
  });

  it("gives the code of an error body", async () => {
    const fetchFn = answering(404, { error: { code: "notFound", message: "System 1 is not" } });

    expect(await new MapApiClient(fetchFn).neighborhood(1, 3)).toEqual({
      kind: "error",
      code: "notFound",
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
