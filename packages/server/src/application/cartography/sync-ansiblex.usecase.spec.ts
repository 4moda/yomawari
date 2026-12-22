import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  ownerIdForCharacter,
  type OwnerId,
} from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { InvalidAnsiblexCandidateError } from "@yomawari/shared/domain/cartography/ansiblex-candidate.service";
import { SelfLoopError } from "@yomawari/shared/domain/cartography/connection.value";
import {
  DuplicateJumpBridgeError,
  WormholeJumpBridgeError,
  type JumpBridgeSet,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import type { AnsiblexSource } from "./ansiblex-source.port";
import type { JumpBridgeSetRepository } from "./jump-bridge-set-repository.port";
import { JumpBridgesUseCase } from "./jump-bridges.usecase";
import { SyncAnsiblexUseCase } from "./sync-ansiblex.usecase";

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

const pilot = toCharacterId(90000001);
const other = toCharacterId(90000002);
const active = () => Promise.resolve(true);
const valid = { systemId: delve, name: "1DQ1-A » Perimeter - Beacon name" };

function makeStore() {
  const saved = new Map<OwnerId, JumpBridgeSet>();
  const put = vi.fn<JumpBridgeSetRepository["put"]>((set) => {
    saved.set(set.ownerId, set);
    return Promise.resolve();
  });
  const repo: JumpBridgeSetRepository = {
    get: (ownerId) => Promise.resolve(saved.get(ownerId) ?? null),
    put,
    delete: (ownerId) => Promise.resolve(void saved.delete(ownerId)),
  };
  return { repo, put, saved };
}

describe("SyncAnsiblexUseCase", () => {
  it("fetches, deduplicates reciprocal structures, checks auth, and saves for the owner only", async () => {
    const { repo, put, saved } = makeStore();
    const bridges = new JumpBridgesUseCase(repo, graph);
    await bridges.saveForCharacter(other, [{ from: jita, to: delve }], 100);
    const otherBefore = saved.get(ownerIdForCharacter(other));

    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockResolvedValue([valid, { systemId: perimeter, name: "Perimeter » 1DQ1-A" }]);
    const stillAuthenticated = vi.fn(() => Promise.resolve(true));
    const useCase = new SyncAnsiblexUseCase({ find }, bridges, graph);

    const result = await useCase.sync(pilot, "synthetic-token", stillAuthenticated, () => 250);

    expect(result).toEqual([
      {
        from: { id: perimeter, name: "Perimeter", securityStatus: 0.954729, securityBand: "high" },
        to: { id: delve, name: "1DQ1-A", securityStatus: -0.35, securityBand: "null" },
      },
    ]);
    expect(saved.get(ownerIdForCharacter(pilot))).toEqual({
      ownerId: ownerIdForCharacter(pilot),
      bridges: [{ from: perimeter, to: delve, kind: "jumpBridge" }],
      lastVerifiedSyncAtMs: 250,
    });
    expect(saved.get(ownerIdForCharacter(other))).toEqual(otherBefore);
    expect(find).toHaveBeenCalledExactlyOnceWith(pilot, "synthetic-token");
    expect(stillAuthenticated).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("distinguishes sync reverse-pair deduplication from manual duplicate rejection", async () => {
    const { repo, saved } = makeStore();
    const bridges = new JumpBridgesUseCase(repo, graph);
    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockResolvedValue([valid, { systemId: perimeter, name: "Perimeter » 1DQ1-A" }]);
    const useCase = new SyncAnsiblexUseCase({ find }, bridges, graph);

    await useCase.sync(pilot, "synthetic-token", active, () => 100);
    const synced = saved.get(ownerIdForCharacter(pilot));
    expect(synced?.bridges).toEqual([{ from: perimeter, to: delve, kind: "jumpBridge" }]);

    await expect(
      bridges.saveForCharacter(pilot, [
        { from: delve, to: perimeter },
        { from: perimeter, to: delve },
      ]),
    ).rejects.toThrow(DuplicateJumpBridgeError);
    expect(saved.get(ownerIdForCharacter(pilot))).toEqual(synced);
  });

  it("saves a verified empty result and replaces the previous set", async () => {
    const { repo, put, saved } = makeStore();
    const bridges = new JumpBridgesUseCase(repo, graph);
    await bridges.saveForCharacter(pilot, [{ from: jita, to: delve }], 100);
    put.mockClear();

    const find = vi.fn<AnsiblexSource["find"]>().mockResolvedValue([]);
    const useCase = new SyncAnsiblexUseCase({ find }, bridges, graph);

    const result = await useCase.sync(pilot, "synthetic-token", active, () => 200);

    expect(result).toEqual([]);
    expect(put).toHaveBeenCalledOnce();
    expect(saved.get(ownerIdForCharacter(pilot))).toEqual({
      ownerId: ownerIdForCharacter(pilot),
      bridges: [],
      lastVerifiedSyncAtMs: 200,
    });
  });

  it.each<
    [
      string,
      readonly { systemId: number; name: string }[],
      new (...args: never[]) => Error,
      boolean,
    ]
  >([
    [
      "malformed name",
      [valid, { systemId: delve, name: "1DQ1-A - Perimeter" }],
      InvalidAnsiblexCandidateError,
      false,
    ],
    [
      "origin mismatch",
      [valid, { systemId: delve, name: "Jita » Perimeter" }],
      InvalidAnsiblexCandidateError,
      false,
    ],
    [
      "unknown destination",
      [valid, { systemId: delve, name: "1DQ1-A » Unknown" }],
      InvalidAnsiblexCandidateError,
      false,
    ],
    ["self-link", [valid, { systemId: delve, name: "1DQ1-A » 1DQ1-A" }], SelfLoopError, false],
    // Wormhole rejection is owned by createJumpBridgeSet inside saveForCharacter (after auth re-check).
    [
      "wormhole destination",
      [valid, { systemId: delve, name: "1DQ1-A » Thera" }],
      WormholeJumpBridgeError,
      true,
    ],
  ])(
    "preserves the previous set when any candidate fails (%s)",
    async (_label, structures, errorType, checksAuth) => {
      const { repo, put, saved } = makeStore();
      const bridges = new JumpBridgesUseCase(repo, graph);
      await bridges.saveForCharacter(pilot, [{ from: jita, to: delve }], 100);
      const previous = saved.get(ownerIdForCharacter(pilot));
      put.mockClear();

      const find = vi.fn<AnsiblexSource["find"]>().mockResolvedValue(structures);
      const stillAuthenticated = vi.fn(active);
      const useCase = new SyncAnsiblexUseCase({ find }, bridges, graph);

      await expect(
        useCase.sync(pilot, "synthetic-token", stillAuthenticated, () => 200),
      ).rejects.toThrow(errorType);
      if (checksAuth) {
        expect(stillAuthenticated).toHaveBeenCalledOnce();
      } else {
        expect(stillAuthenticated).not.toHaveBeenCalled();
      }
      expect(put).not.toHaveBeenCalled();
      expect(saved.get(ownerIdForCharacter(pilot))).toEqual(previous);
    },
  );

  it("preserves the previous set when the source fails", async () => {
    const { repo, put, saved } = makeStore();
    const bridges = new JumpBridgesUseCase(repo, graph);
    await bridges.saveForCharacter(pilot, [{ from: jita, to: delve }], 100);
    const previous = saved.get(ownerIdForCharacter(pilot));
    put.mockClear();

    const find = vi.fn<AnsiblexSource["find"]>().mockRejectedValue(new Error("upstream failure"));
    const stillAuthenticated = vi.fn(active);
    const useCase = new SyncAnsiblexUseCase({ find }, bridges, graph);

    await expect(
      useCase.sync(pilot, "synthetic-token", stillAuthenticated, () => 200),
    ).rejects.toThrow("upstream failure");
    expect(stillAuthenticated).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(saved.get(ownerIdForCharacter(pilot))).toEqual(previous);
  });

  it("does not save when the session ends during sync, including for a valid empty result", async () => {
    const { repo, put, saved } = makeStore();
    const bridges = new JumpBridgesUseCase(repo, graph);
    await bridges.saveForCharacter(pilot, [{ from: jita, to: delve }], 100);
    const previous = saved.get(ownerIdForCharacter(pilot));
    put.mockClear();

    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockResolvedValueOnce([valid])
      .mockResolvedValueOnce([]);
    const useCase = new SyncAnsiblexUseCase({ find }, bridges, graph);

    expect(
      await useCase.sync(
        pilot,
        "synthetic-token",
        () => Promise.resolve(false),
        () => 200,
      ),
    ).toBe("sessionEnded");
    expect(
      await useCase.sync(
        pilot,
        "synthetic-token",
        () => Promise.resolve(false),
        () => 300,
      ),
    ).toBe("sessionEnded");
    expect(put).not.toHaveBeenCalled();
    expect(saved.get(ownerIdForCharacter(pilot))).toEqual(previous);
  });
});
