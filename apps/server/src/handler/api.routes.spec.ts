import { describe, expect, it } from "vitest";
import { apiError } from "@yomawari/shared/api-error";
import { HEALTH_PATH } from "@yomawari/shared/health";
import {
  NEIGHBORHOOD_PATH,
  SYSTEM_SEARCH_PATH,
  type NeighborhoodResponse,
} from "@yomawari/shared/map";
import type { MapController } from "../cartography/presentation/map.controller";
import type { SystemController } from "../cartography/presentation/system.controller";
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
/** Finds Jita for "ji"; any other q is a bad request. */
const system: Pick<SystemController, "search"> = {
  search: ({ q }) =>
    q === "ji"
      ? { systems: [{ id: 1, name: "Jita", securityStatus: 0.9, securityBand: "high" }] }
      : apiError("badRequest", "bad"),
};
const routes = createApiRoutes({ health: new HealthController(), map, system });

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

  it("routes GET /api/systems/search to the system controller with the query", async () => {
    const search = route(SYSTEM_SEARCH_PATH);

    expect(await search.handle({ query: { q: "ji" } })).toEqual({
      status: 200,
      body: { systems: [{ id: 1, name: "Jita", securityStatus: 0.9, securityBand: "high" }] },
    });
    expect((await search.handle({ query: {} })).status).toBe(400);
  });

  it("has no duplicate method and path pairs", () => {
    const keys = routes.map((r) => `${r.method} ${r.path}`);

    expect(new Set(keys).size).toBe(keys.length);
  });
});
