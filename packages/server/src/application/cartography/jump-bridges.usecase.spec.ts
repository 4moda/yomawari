import { describe, expect, it } from "vitest";
import { JUMP_BRIDGES_MAX as SHARED_MAX } from "@yomawari/shared/jump-bridges";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  ownerIdForCharacter,
  type OwnerId,
} from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { SelfLoopError } from "@yomawari/shared/domain/cartography/connection.value";
import {
  DuplicateJumpBridgeError,
  JUMP_BRIDGES_MAX,
  WormholeJumpBridgeError,
  type JumpBridgeSet,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import {
  JumpGraph,
  UnknownSystemError,
} from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import type { JumpBridgeSetRepository } from "./jump-bridge-set-repository.port";
import { JumpBridgesUseCase } from "./jump-bridges.usecase";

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

function fakeRepo() {
  const map = new Map<OwnerId, JumpBridgeSet>();
  const repo: JumpBridgeSetRepository = {
    get: (ownerId) => Promise.resolve(map.get(ownerId) ?? null),
    put: (set) => Promise.resolve(void map.set(set.ownerId, set)),
    delete: (ownerId) => Promise.resolve(void map.delete(ownerId)),
  };
  return { repo, map };
}

const pilotA = toCharacterId(90000001);
const pilotB = toCharacterId(90000002);

describe("JumpBridgesUseCase", () => {
  it("keeps domain and shared max constants in sync", () => {
    expect(JUMP_BRIDGES_MAX).toBe(SHARED_MAX);
  });

  it("returns empty lists for an unsaved character", async () => {
    const useCase = new JumpBridgesUseCase(fakeRepo().repo, graph);

    expect(await useCase.getForCharacter(pilotA)).toEqual([]);
    expect(await useCase.getConnectionsForCharacter(pilotA)).toEqual([]);
  });

  it("validates, saves, enriches, and isolates jump bridges per character", async () => {
    const useCase = new JumpBridgesUseCase(fakeRepo().repo, graph);

    const saved = await useCase.saveForCharacter(pilotA, [
      { from: delve, to: jita },
      { from: perimeter, to: jita },
    ]);

    expect(saved).toEqual([
      {
        from: { id: jita, name: "Jita", securityStatus: 0.945913, securityBand: "high" },
        to: { id: perimeter, name: "Perimeter", securityStatus: 0.954729, securityBand: "high" },
      },
      {
        from: { id: jita, name: "Jita", securityStatus: 0.945913, securityBand: "high" },
        to: { id: delve, name: "1DQ1-A", securityStatus: -0.35, securityBand: "null" },
      },
    ]);
    expect(await useCase.getForCharacter(pilotA)).toEqual(saved);
    expect(await useCase.getConnectionsForCharacter(pilotA)).toEqual([
      { from: jita, to: perimeter, kind: "jumpBridge" },
      { from: jita, to: delve, kind: "jumpBridge" },
    ]);
    expect(await useCase.getForCharacter(pilotB)).toEqual([]);
  });

  it("rejects invalid pairs without overwriting existing bridges", async () => {
    const { repo, map } = fakeRepo();
    const useCase = new JumpBridgesUseCase(repo, graph);
    await useCase.saveForCharacter(pilotA, [{ from: jita, to: delve }], 100);
    const previous = map.get(ownerIdForCharacter(pilotA));

    await expect(useCase.saveForCharacter(pilotA, [{ from: jita, to: jita }], 200)).rejects.toThrow(
      SelfLoopError,
    );
    await expect(
      useCase.saveForCharacter(pilotA, [{ from: jita, to: 30009999 }], 200),
    ).rejects.toThrow(UnknownSystemError);
    await expect(
      useCase.saveForCharacter(pilotA, [{ from: jita, to: thera }], 200),
    ).rejects.toThrow(WormholeJumpBridgeError);
    await expect(
      useCase.saveForCharacter(
        pilotA,
        [
          { from: jita, to: delve },
          { from: delve, to: jita },
        ],
        200,
      ),
    ).rejects.toThrow(DuplicateJumpBridgeError);

    expect(map.get(ownerIdForCharacter(pilotA))).toEqual(previous);
    expect(await useCase.getConnectionsForCharacter(pilotA)).toEqual([
      { from: jita, to: delve, kind: "jumpBridge" },
    ]);
  });

  it("replaces an existing set when saving a verified empty set", async () => {
    const { repo, map } = fakeRepo();
    const useCase = new JumpBridgesUseCase(repo, graph);
    await useCase.saveForCharacter(pilotA, [{ from: jita, to: delve }], 100);

    expect(await useCase.saveForCharacter(pilotA, [], 200)).toEqual([]);
    expect(map.get(ownerIdForCharacter(pilotA))).toEqual({
      ownerId: ownerIdForCharacter(pilotA),
      bridges: [],
      lastVerifiedSyncAtMs: 200,
    });
  });
});
