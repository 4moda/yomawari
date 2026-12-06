import { describe, expect, it } from "vitest";
import { apiError } from "@yomawari/shared/api-error";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { NEIGHBORHOOD_PATH, type NeighborhoodResponse } from "@yomawari/shared/map";
import type { MapController } from "../cartography/presentation/map.controller";
import { HealthController } from "../health/presentation/health.controller";
import { createApiRoutes, type ApiRoute } from "./api.routes";

/** Knows system 7 only; a system that is not a number is a bad request, "500" fails. */
const map: Pick<MapController, "neighborhood"> = {
  neighborhood: ({ system }) => {
    if (system === undefined || !/^[0-9]+$/.test(system)) return apiError("badRequest", "bad");
    if (system === "500") return apiError("internal", "failed");
    if (system !== "7") return apiError("notFound", "unknown");
    const body: NeighborhoodResponse = {
      start: 7,
      box: { width: 1000, height: 1000 },
      systems: [],
      connections: [],
      sdeBuildNumber: 1,
    };
    return body;
  },
};
const routes = createApiRoutes({ health: new HealthController(), map });

function route(path: string): ApiRoute {
  const found = routes.find((r) => r.method === "GET" && r.path === path);
  if (found === undefined) throw new Error(`No GET ${path}`);
  return found;
}

describe("createApiRoutes", () => {
  it("routes GET /api/health to the health controller", async () => {
    expect(await route(HEALTH_PATH).handle({ query: {} })).toEqual({
      status: 200,
      body: { status: "ok" },
    });
  });

  it("routes GET /api/map/neighborhood to the map controller with the query", async () => {
    const reply = await route(NEIGHBORHOOD_PATH).handle({ query: { system: "7" } });

    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ start: 7 });
  });

  it("gives 400 for badRequest, 404 for notFound and 500 for internal", async () => {
    const neighborhood = route(NEIGHBORHOOD_PATH);

    expect((await neighborhood.handle({ query: { system: "x" } })).status).toBe(400);
    expect((await neighborhood.handle({ query: { system: "500" } })).status).toBe(500);
    expect(await neighborhood.handle({ query: { system: "8" } })).toEqual({
      status: 404,
      body: { error: { code: "notFound", message: "unknown" } },
    });
  });

  it("has no duplicate method and path pairs", () => {
    const keys = routes.map((r) => `${r.method} ${r.path}`);

    expect(new Set(keys).size).toBe(keys.length);
  });
});
