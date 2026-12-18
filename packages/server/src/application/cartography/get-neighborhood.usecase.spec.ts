import { describe, expect, it } from "vitest";
import { NEIGHBORHOOD_MAX_JUMPS } from "@yomawari/shared/map";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { createConnection } from "@yomawari/shared/domain/cartography/connection.value";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import {
  GetNeighborhoodUseCase,
  NEIGHBORHOOD_VIEWPORT,
  type Neighborhood,
} from "./get-neighborhood.usecase";

const id = toSystemId;
const J = 31000001; // a J-space system: no position2D

/**
 *   3 ------ 4      stargates 1-2, 1-3, 2-3, 3-4, 2-J; an Ansiblex 1-4
 *  / \
 * 1 - 2 - J
 */
function system(n: number, securityStatus: number, position2D: { x: number; y: number } | null) {
  return createSolarSystem({
    id: id(n),
    name: `S${String(n)}`,
    securityStatus,
    regionId: 1,
    constellationId: 1,
    position: { x: 0, y: 0, z: 0 },
    position2D,
  });
}

const graph = JumpGraph.build(
  [
    system(1, 0.9, { x: 0, y: 0 }),
    system(2, 0.3, { x: 10, y: 0 }),
    system(3, -0.2, { x: 5, y: 10 }),
    system(4, 0.5, { x: 20, y: 10 }),
    system(J, -1, null),
  ],
  [
    createConnection(id(1), id(2), "stargate"),
    createConnection(id(1), id(3), "stargate"),
    createConnection(id(3), id(2), "stargate"), // given larger id first
    createConnection(id(3), id(4), "stargate"),
    createConnection(id(2), id(J), "stargate"),
    createConnection(id(1), id(4), "jumpBridge"),
  ],
);
const sdeVersion = { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" };
const useCase = new GetNeighborhoodUseCase(graph, sdeVersion);

function neighborhood(start: number, jumps: number, includeJumpBridges = false): Neighborhood {
  const result = useCase.execute({ systemId: id(start), jumps, includeJumpBridges });
  if (result.kind !== "found") throw new Error(`expected found, got ${result.kind}`);
  return result.neighborhood;
}

/** Connections as "from-to:kind". */
function pairs(n: Neighborhood) {
  return n.connections.map((c) => `${String(c.from)}-${String(c.to)}:${c.kind}`);
}

describe("GetNeighborhoodUseCase", () => {
  it("gives the systems in jump order with their band, distance and projected point", () => {
    const n = neighborhood(1, 1);

    expect(n.start).toBe(1);
    expect(n.viewport).toEqual(NEIGHBORHOOD_VIEWPORT);
    expect(n.sdeVersion).toEqual(sdeVersion);
    // A 10 x 10 box scaled by 90 into 1000 x 1000 with padding 50; y flipped.
    expect(n.systems).toEqual([
      {
        id: 1,
        name: "S1",
        securityStatus: 0.9,
        securityBand: "high",
        distance: 0,
        point: { x: 50, y: 950 },
      },
      {
        id: 2,
        name: "S2",
        securityStatus: 0.3,
        securityBand: "low",
        distance: 1,
        point: { x: 950, y: 950 },
      },
      {
        id: 3,
        name: "S3",
        securityStatus: -0.2,
        securityBand: "null",
        distance: 1,
        point: { x: 500, y: 50 },
      },
    ]);
  });

  it("lists each connection between found systems once, the outer ring included", () => {
    expect(pairs(neighborhood(1, 1))).toEqual(["1-2:stargate", "1-3:stargate", "2-3:stargate"]);
  });

  it("projects only the found systems, so the box fits the neighbourhood", () => {
    const n = neighborhood(4, 0);

    expect(n.systems.map((s) => s.point)).toEqual([{ x: 500, y: 500 }]);
    expect(n.connections).toEqual([]);
  });

  it("uses Ansiblex jump bridges only when asked", () => {
    expect(neighborhood(1, 1, true).systems.map((s) => s.id)).toEqual([1, 2, 3, 4]);
    expect(pairs(neighborhood(1, 1, true))).toEqual([
      "1-2:stargate",
      "1-3:stargate",
      "1-4:jumpBridge",
      "2-3:stargate",
      "3-4:stargate",
    ]);
  });

  it("gives J-space systems no point", () => {
    const j = neighborhood(J, 1).systems.find((s) => s.id === J);

    expect(j).toMatchObject({ securityBand: "wormhole", distance: 0, point: null });
  });

  it("reports an unknown start system as a result", () => {
    const result = useCase.execute({ systemId: id(99), jumps: 1, includeJumpBridges: false });

    expect(result).toEqual({ kind: "unknownSystem", systemId: 99 });
  });

  it("accepts 0 to NEIGHBORHOOD_MAX_JUMPS jumps", () => {
    expect(NEIGHBORHOOD_MAX_JUMPS).toBe(10);
    expect(neighborhood(1, NEIGHBORHOOD_MAX_JUMPS).systems).toHaveLength(5);
  });

  it.each([-1, 1.5, NEIGHBORHOOD_MAX_JUMPS + 1, Number.NaN])("throws for %s jumps", (jumps) => {
    expect(() => useCase.execute({ systemId: id(1), jumps, includeJumpBridges: false })).toThrow(
      RangeError,
    );
  });

  it("overlays caller-supplied jumpBridges only when includeJumpBridges is true without mutating the base graph", () => {
    const stargateOnlyGraph = JumpGraph.build(
      [
        system(1, 0.9, { x: 0, y: 0 }),
        system(2, 0.3, { x: 10, y: 0 }),
        system(4, 0.5, { x: 20, y: 10 }),
      ],
      [createConnection(id(1), id(2), "stargate")],
    );
    const uc = new GetNeighborhoodUseCase(stargateOnlyGraph, sdeVersion);
    const extra = [createConnection(id(1), id(4), "jumpBridge")];

    const withExtra = uc.execute({
      systemId: id(1),
      jumps: 1,
      includeJumpBridges: true,
      jumpBridges: extra,
    });
    expect(withExtra.kind).toBe("found");
    if (withExtra.kind === "found") {
      expect(withExtra.neighborhood.systems.map((s) => s.id)).toEqual([1, 2, 4]);
      expect(pairs(withExtra.neighborhood)).toEqual(["1-2:stargate", "1-4:jumpBridge"]);
    }

    // Disabled jumpBridges ignores the overlay, and the shared base graph remains untouched.
    const disabled = uc.execute({
      systemId: id(1),
      jumps: 1,
      includeJumpBridges: false,
      jumpBridges: extra,
    });
    expect(disabled.kind).toBe("found");
    if (disabled.kind === "found") {
      expect(disabled.neighborhood.systems.map((s) => s.id)).toEqual([1, 2]);
    }

    const withoutExtra = uc.execute({ systemId: id(1), jumps: 1, includeJumpBridges: true });
    expect(withoutExtra.kind).toBe("found");
    if (withoutExtra.kind === "found") {
      expect(withoutExtra.neighborhood.systems.map((s) => s.id)).toEqual([1, 2]);
    }
  });
});
