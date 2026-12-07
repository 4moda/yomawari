import { describe, expect, it } from "vitest";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { NEIGHBORHOOD_PATH, SYSTEM_SEARCH_PATH } from "@yomawari/shared/map";
import { loadStarMap } from "./cartography/infrastructure/star-map.loader";
import { createApp } from "./composition-root";

function system(id: number, name: string, securityStatus: number, x: number) {
  return {
    id,
    name,
    securityStatus,
    securityBand: "high" as const,
    regionId: 10000002,
    constellationId: 20000020,
    position: { x: 0, y: 0, z: 0 },
    position2D: { x, y: 0 },
    universeMap: { x, y: 0 },
  };
}

/** A tiny map in the file format: Jita - Perimeter - Niyabainen in a line. */
const starMap = loadStarMap({
  formatVersion: 2,
  sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
  universeMapBox: { width: 10000, height: 10000 },
  regions: [{ id: 10000002, name: "The Forge" }],
  constellations: [{ id: 20000020, name: "Kimotoro", regionId: 10000002 }],
  systems: [
    system(30000142, "Jita", 0.945913, 0),
    system(30000144, "Perimeter", 0.954729, 10),
    system(30000145, "Niyabainen", 0.947663, 20),
  ],
  stargates: [
    { from: 30000142, to: 30000144 },
    { from: 30000144, to: 30000145 },
  ],
});

describe("createApp", () => {
  const app = createApp(starMap);

  it("serves the health check", async () => {
    const response = await app.request(HEALTH_PATH);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("serves the neighbourhood of a system from the star map", async () => {
    const response = await app.request(`${NEIGHBORHOOD_PATH}?system=30000142&jumps=1`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      start: 30000142,
      box: { width: 1000, height: 1000 },
      systems: [
        {
          id: 30000142,
          name: "Jita",
          securityStatus: 0.945913,
          securityBand: "high",
          distance: 0,
          point: { x: 50, y: 500 },
        },
        {
          id: 30000144,
          name: "Perimeter",
          securityStatus: 0.954729,
          securityBand: "high",
          distance: 1,
          point: { x: 950, y: 500 },
        },
      ],
      connections: [{ from: 30000142, to: 30000144, kind: "stargate" }],
      sdeBuildNumber: 3772124,
    });
  });

  it("answers bad query values with 400 and an unknown system with 404", async () => {
    const bad = await app.request(`${NEIGHBORHOOD_PATH}?system=30000142&jumps=99`);
    const unknown = await app.request(`${NEIGHBORHOOD_PATH}?system=30000001`);

    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({
      error: { code: "badRequest", message: "jumps must be a whole number from 0 to 10" },
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ error: { code: "notFound" } });
  });

  it("serves the system name search from the star map", async () => {
    const found = await app.request(`${SYSTEM_SEARCH_PATH}?q=JI`);
    const tooShort = await app.request(`${SYSTEM_SEARCH_PATH}?q=J`);

    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({
      systems: [{ id: 30000142, name: "Jita", securityStatus: 0.945913, securityBand: "high" }],
    });
    expect(tooShort.status).toBe(400);
  });

  it("returns 404 for unknown paths", async () => {
    const response = await app.request("/api/unknown");

    expect(response.status).toBe(404);
  });
});
