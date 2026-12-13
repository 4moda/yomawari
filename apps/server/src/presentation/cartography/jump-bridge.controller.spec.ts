import { describe, expect, it } from "vitest";
import { isApiErrorResponse } from "@yomawari/shared/api-error";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import type { OwnerId } from "../../shared-kernel/owner-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import type { JumpBridgeSetRepository } from "../../application/cartography/jump-bridge-set-repository.port";
import { JumpBridgesUseCase } from "../../application/cartography/jump-bridges.usecase";
import type { JumpBridgeSet } from "../../domain/cartography/jump-bridge-set.entity";
import { JumpGraph } from "../../domain/cartography/jump-graph.service";
import { createSolarSystem } from "../../domain/cartography/solar-system.entity";
import { JumpBridgeController } from "./jump-bridge.controller";

function system(id: number, name: string, securityStatus: number) {
  return createSolarSystem({
    id: toSystemId(id),
    name,
    securityStatus,
    regionId: 10000002,
    constellationId: 20000020,
    position: { x: 0, y: 0, z: 0 },
    position2D: id >= 31000000 ? null : { x: 0, y: 0 },
  });
}

const jita = 30000142;
const perimeter = 30000144;
const delve = 30004759;
const thera = 31000005;

const graph = JumpGraph.build(
  [
    system(jita, "Jita", 0.945913),
    system(perimeter, "Perimeter", 0.954729),
    system(delve, "1DQ1-A", -0.35),
    system(thera, "Thera", -1.0),
  ],
  [],
);

function makeController(repo?: JumpBridgeSetRepository) {
  const saved = new Map<OwnerId, JumpBridgeSet>();
  const store: JumpBridgeSetRepository = repo ?? {
    get: (ownerId) => Promise.resolve(saved.get(ownerId) ?? null),
    put: (set) => Promise.resolve(void saved.set(set.ownerId, set)),
    delete: (ownerId) => Promise.resolve(void saved.delete(ownerId)),
  };
  return new JumpBridgeController(new JumpBridgesUseCase(store, graph));
}

const pilot = toCharacterId(90000001);

describe("JumpBridgeController", () => {
  it("returns an empty bridge list when nothing is saved yet", async () => {
    const controller = makeController();

    expect(await controller.get(pilot)).toEqual({ bridges: [] });
  });

  it("saves and returns normalized, enriched jump bridges", async () => {
    const controller = makeController();

    const updated = await controller.update(pilot, {
      bridges: [{ from: delve, to: jita }],
    });

    expect(updated).toEqual({
      bridges: [
        {
          from: { id: jita, name: "Jita", securityStatus: 0.945913, securityBand: "high" },
          to: { id: delve, name: "1DQ1-A", securityStatus: -0.35, securityBand: "null" },
        },
      ],
    });
    expect(await controller.get(pilot)).toEqual(updated);
  });

  it.each<[string, unknown]>([
    ["undefined body", undefined],
    ["null body", null],
    ["array body", []],
    ["missing bridges", {}],
    ["non-array bridges", { bridges: "nope" }],
    ["non-object entry", { bridges: [123] }],
    ["null entry", { bridges: [null] }],
    ["non-numeric from", { bridges: [{ from: "30000142", to: delve }] }],
    ["non-numeric to", { bridges: [{ from: jita, to: "30004759" }] }],
    ["self-loop", { bridges: [{ from: jita, to: jita }] }],
    ["unknown system", { bridges: [{ from: jita, to: 30009999 }] }],
    ["wormhole system", { bridges: [{ from: jita, to: thera }] }],
    [
      "duplicate pair (reversed)",
      {
        bridges: [
          { from: jita, to: delve },
          { from: delve, to: jita },
        ],
      },
    ],
    ["non-positive system id", { bridges: [{ from: 0, to: delve }] }],
    ["fractional system id", { bridges: [{ from: 1.5, to: delve }] }],
  ])("returns badRequest for %s", async (_label, body) => {
    const controller = makeController();
    const result = await controller.update(pilot, body);

    expect(isApiErrorResponse(result) && result.error.code).toBe("badRequest");
  });

  it("rethrows unexpected repository errors", async () => {
    const broken: JumpBridgeSetRepository = {
      get: () => Promise.resolve(null),
      put: () => Promise.reject(new Error("database is locked")),
      delete: () => Promise.resolve(),
    };
    const controller = makeController(broken);

    await expect(
      controller.update(pilot, { bridges: [{ from: jita, to: perimeter }] }),
    ).rejects.toThrow("database is locked");
  });
});
