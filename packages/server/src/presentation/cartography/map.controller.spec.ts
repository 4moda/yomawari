import { describe, expect, it } from "vitest";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import { NEIGHBORHOOD_DEFAULT_JUMPS } from "@yomawari/shared/map";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { GetNeighborhoodUseCase } from "../../application/cartography/get-neighborhood.usecase";
import { createConnection } from "@yomawari/shared/domain/cartography/connection.value";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import { MapController } from "./map.controller";

/** Systems 1..5 in a line, 1-2-3-4-5, at x = 0, 3, 7, 9, 12 and y = 0; an Ansiblex 1-5. */
const graph = JumpGraph.build(
  [1, 2, 3, 4, 5].map((n) =>
    createSolarSystem({
      id: toSystemId(n),
      name: `S${String(n)}`,
      securityStatus: 0.5,
      regionId: 1,
      constellationId: 1,
      position: { x: 0, y: 0, z: 0 },
      position2D: { x: [0, 3, 7, 9, 12][n - 1] ?? 0, y: 0 },
    }),
  ),
  [
    ...[1, 2, 3, 4].map((n) => createConnection(toSystemId(n), toSystemId(n + 1), "stargate")),
    createConnection(toSystemId(1), toSystemId(5), "jumpBridge"),
  ],
);
const controller = new MapController(
  new GetNeighborhoodUseCase(graph, { buildNumber: 42, releaseDate: "2026-12-02T11:06:48Z" }),
);

async function ids(query: Record<string, string>) {
  const body = await controller.neighborhood(query);
  if (isApiErrorResponse(body)) throw new Error(body.error.message);
  return body.systems.map((s) => s.id);
}

describe("MapController.neighborhood", () => {
  it("shapes the neighbourhood as the API response", async () => {
    const body = await controller.neighborhood({ system: "1", jumps: "1", jumpBridges: "false" });

    expect(body).toEqual({
      start: 1,
      box: { width: 1000, height: 1000 },
      systems: [
        {
          id: 1,
          name: "S1",
          securityStatus: 0.5,
          securityBand: "high",
          distance: 0,
          point: { x: 50, y: 500 },
        },
        {
          id: 2,
          name: "S2",
          securityStatus: 0.5,
          securityBand: "high",
          distance: 1,
          point: { x: 950, y: 500 },
        },
      ],
      connections: [{ from: 1, to: 2, kind: "stargate" }],
      sdeBuildNumber: 42,
    });
  });

  it("rounds points to 0.1", async () => {
    const body = await controller.neighborhood({ system: "1", jumps: "2", jumpBridges: "false" });
    if (isApiErrorResponse(body)) throw new Error(body.error.message);

    // x 0..7 fills 900 units from 50, so x = 3 lands at 50 + 900 * 3 / 7 = 435.714...
    expect(body.systems.map((s) => s.point?.x)).toEqual([50, 435.7, 950]);
  });

  it(`defaults to ${String(NEIGHBORHOOD_DEFAULT_JUMPS)} jumps with Ansiblex jump bridges`, async () => {
    expect(NEIGHBORHOOD_DEFAULT_JUMPS).toBe(3);
    expect(await ids({ system: "3" })).toEqual([3, 2, 4, 1, 5]);
    expect(await ids({ system: "1", jumps: "1" })).toEqual([1, 2, 5]);
    expect(await ids({ system: "1", jumps: "1", jumpBridges: "false" })).toEqual([1, 2]);
  });

  it("returns notFound for a system that is not on the map", async () => {
    expect(await controller.neighborhood({ system: "99" })).toEqual({
      error: { code: "notFound", message: "System 99 is not on the map" },
    });
  });

  it.each([
    ["no system", {}],
    ["an empty system", { system: "" }],
    ["a system that is not a number", { system: "Jita" }],
    ["system 0", { system: "0" }],
    ["a negative system", { system: "-1" }],
    ["a fractional system", { system: "1.5" }],
    ["a system past the safe integers", { system: "99999999999999999999" }],
    ["negative jumps", { system: "1", jumps: "-1" }],
    ["fractional jumps", { system: "1", jumps: "1.5" }],
    ["too many jumps", { system: "1", jumps: "11" }],
    ["empty jumps", { system: "1", jumps: "" }],
    ["jumpBridges that is not true or false", { system: "1", jumpBridges: "yes" }],
  ])("returns badRequest for %s", async (_label, query: Record<string, string>) => {
    const body = await controller.neighborhood(query);

    expect(isApiErrorResponse(body) && body.error.code).toBe("badRequest");
  });

  it("accepts the jump cap", async () => {
    expect(await ids({ system: "1", jumps: "10" })).toEqual([1, 2, 5, 3, 4]);
  });

  it("overlays a logged-in character's jump bridges when jumpBridges is true", async () => {
    const stargateGraph = JumpGraph.build(
      [1, 2, 3].map((n) =>
        createSolarSystem({
          id: toSystemId(n),
          name: `S${String(n)}`,
          securityStatus: 0.5,
          regionId: 1,
          constellationId: 1,
          position: { x: 0, y: 0, z: 0 },
          position2D: { x: n * 10, y: 0 },
        }),
      ),
      [createConnection(toSystemId(1), toSystemId(2), "stargate")],
    );
    const pilot = toCharacterId(90000001);
    const withBridges = new MapController(
      new GetNeighborhoodUseCase(stargateGraph, {
        buildNumber: 42,
        releaseDate: "2026-12-02T11:06:48Z",
      }),
      {
        getConnectionsForCharacter: (id) =>
          Promise.resolve(
            id === pilot ? [createConnection(toSystemId(1), toSystemId(3), "jumpBridge")] : [],
          ),
      },
    );

    const anon = await withBridges.neighborhood({ system: "1", jumps: "1" });
    const authed = await withBridges.neighborhood({ system: "1", jumps: "1" }, pilot);
    const disabled = await withBridges.neighborhood(
      { system: "1", jumps: "1", jumpBridges: "false" },
      pilot,
    );

    expect(isApiErrorResponse(anon) ? [] : anon.systems.map((s) => s.id)).toEqual([1, 2]);
    expect(isApiErrorResponse(authed) ? [] : authed.systems.map((s) => s.id)).toEqual([1, 2, 3]);
    expect(isApiErrorResponse(authed) ? [] : authed.connections).toEqual([
      { from: 1, to: 2, kind: "stargate" },
      { from: 1, to: 3, kind: "jumpBridge" },
    ]);
    expect(isApiErrorResponse(disabled) ? [] : disabled.systems.map((s) => s.id)).toEqual([1, 2]);
  });
});
