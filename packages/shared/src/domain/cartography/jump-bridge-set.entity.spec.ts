import { describe, expect, it } from "vitest";
import { toOwnerId } from "../shared-kernel/owner-id.value";
import { toSystemId } from "../shared-kernel/system-id.value";
import { SelfLoopError } from "./connection.value";
import {
  ANSIBLEX_SYNC_INTERVAL_MS,
  createJumpBridgeSet,
  DuplicateJumpBridgeError,
  emptyJumpBridgeSet,
  isAnsiblexSyncDue,
  JUMP_BRIDGES_MAX,
  restoreJumpBridgeSet,
  WormholeJumpBridgeError,
} from "./jump-bridge-set.entity";
import { JumpGraph, UnknownSystemError } from "./jump-graph.service";
import { createSolarSystem } from "./solar-system.entity";

const owner = toOwnerId("character:90000001");

function system(id: number, name: string, securityStatus = 0.5) {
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
const urlen = 30000139;
const delve = 30004759;
const thera = 31000005;

const graph = JumpGraph.build(
  [
    system(jita, "Jita", 0.95),
    system(perimeter, "Perimeter", 0.95),
    system(urlen, "Urlen", 0.95),
    system(delve, "1DQ1-A", -0.35),
    system(thera, "Thera", -1.0),
  ],
  [],
);

describe("emptyJumpBridgeSet", () => {
  it("returns a frozen empty JumpBridgeSet for the owner", () => {
    const empty = emptyJumpBridgeSet(owner);

    expect(empty).toEqual({ ownerId: owner, bridges: [] });
    expect(Object.isFrozen(empty)).toBe(true);
    expect(Object.isFrozen(empty.bridges)).toBe(true);
  });
});

describe("isAnsiblexSyncDue", () => {
  it("is due without a successful sync, or once the last one is an hour old", () => {
    const at = 1_000;
    expect(isAnsiblexSyncDue(emptyJumpBridgeSet(owner), at)).toBe(true);
    const synced = restoreJumpBridgeSet(owner, [], at);
    expect(isAnsiblexSyncDue(synced, at + ANSIBLEX_SYNC_INTERVAL_MS - 1)).toBe(false);
    expect(isAnsiblexSyncDue(synced, at + ANSIBLEX_SYNC_INTERVAL_MS)).toBe(true);
  });
});

describe("createJumpBridgeSet", () => {
  it("rejects invalid sync times without accepting them as evidence", () => {
    for (const invalid of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(() => createJumpBridgeSet(owner, [], graph, invalid)).toThrow(RangeError);
      expect(() => restoreJumpBridgeSet(owner, [], invalid)).toThrow(RangeError);
    }
  });

  it("normalizes from < to, assigns kind jumpBridge, and sorts deterministically", () => {
    const set = createJumpBridgeSet(
      owner,
      [
        { from: delve, to: jita },
        { from: perimeter, to: urlen },
        { from: jita, to: urlen },
      ],
      graph,
    );

    expect(set).toEqual({
      ownerId: owner,
      bridges: [
        { from: urlen, to: jita, kind: "jumpBridge" },
        { from: urlen, to: perimeter, kind: "jumpBridge" },
        { from: jita, to: delve, kind: "jumpBridge" },
      ],
    });
    expect(Object.isFrozen(set)).toBe(true);
    expect(Object.isFrozen(set.bridges)).toBe(true);
    expect(Object.isFrozen(set.bridges[0])).toBe(true);
  });

  it("rejects self-loops with SelfLoopError", () => {
    expect(() => createJumpBridgeSet(owner, [{ from: jita, to: jita }], graph)).toThrow(
      SelfLoopError,
    );
  });

  it("rejects unknown systems with UnknownSystemError", () => {
    expect(() => createJumpBridgeSet(owner, [{ from: jita, to: 30009999 }], graph)).toThrow(
      UnknownSystemError,
    );
    expect(() => createJumpBridgeSet(owner, [{ from: 30009999, to: jita }], graph)).toThrow(
      UnknownSystemError,
    );
  });

  it("rejects wormhole / J-space systems with WormholeJumpBridgeError", () => {
    expect(() => createJumpBridgeSet(owner, [{ from: jita, to: thera }], graph)).toThrow(
      WormholeJumpBridgeError,
    );
    expect(() => createJumpBridgeSet(owner, [{ from: thera, to: delve }], graph)).toThrow(
      WormholeJumpBridgeError,
    );
  });

  it("rejects duplicate pairs regardless of order with DuplicateJumpBridgeError", () => {
    expect(() =>
      createJumpBridgeSet(
        owner,
        [
          { from: jita, to: delve },
          { from: jita, to: delve },
        ],
        graph,
      ),
    ).toThrow(DuplicateJumpBridgeError);

    expect(() =>
      createJumpBridgeSet(
        owner,
        [
          { from: jita, to: delve },
          { from: delve, to: jita },
        ],
        graph,
      ),
    ).toThrow(DuplicateJumpBridgeError);
  });

  it("rejects invalid system ids with RangeError", () => {
    expect(() => createJumpBridgeSet(owner, [{ from: 0, to: jita }], graph)).toThrow(RangeError);
    expect(() => createJumpBridgeSet(owner, [{ from: jita, to: -1 }], graph)).toThrow(RangeError);
    expect(() => createJumpBridgeSet(owner, [{ from: 1.5, to: jita }], graph)).toThrow(RangeError);
    expect(() => createJumpBridgeSet(owner, [{ from: Number.NaN, to: jita }], graph)).toThrow(
      RangeError,
    );
  });

  it("allows up to JUMP_BRIDGES_MAX pairs and rejects more with RangeError", () => {
    const manySystems = Array.from({ length: JUMP_BRIDGES_MAX + 2 }, (_, index) =>
      system(30000001 + index, `S${String(index)}`),
    );
    const bigGraph = JumpGraph.build(manySystems, []);
    const atCap = Array.from({ length: JUMP_BRIDGES_MAX }, (_, index) => ({
      from: 30000001,
      to: 30000002 + index,
    }));

    expect(createJumpBridgeSet(owner, atCap, bigGraph).bridges).toHaveLength(JUMP_BRIDGES_MAX);

    const overCap = [...atCap, { from: 30000001, to: 30000002 + JUMP_BRIDGES_MAX }];
    expect(() => createJumpBridgeSet(owner, overCap, bigGraph)).toThrow(RangeError);
  });
});

describe("restoreJumpBridgeSet", () => {
  it("normalizes and sorts persisted pairs without a graph", () => {
    const set = restoreJumpBridgeSet(owner, [
      { from: delve, to: jita },
      { from: perimeter, to: urlen },
    ]);

    expect(set.bridges).toEqual([
      { from: urlen, to: perimeter, kind: "jumpBridge" },
      { from: jita, to: delve, kind: "jumpBridge" },
    ]);
  });

  it("still rejects wormhole ids, self-loops, duplicates, and over-cap lists", () => {
    expect(() => restoreJumpBridgeSet(owner, [{ from: jita, to: thera }])).toThrow(
      WormholeJumpBridgeError,
    );
    expect(() => restoreJumpBridgeSet(owner, [{ from: jita, to: jita }])).toThrow(SelfLoopError);
    expect(() =>
      restoreJumpBridgeSet(owner, [
        { from: jita, to: delve },
        { from: delve, to: jita },
      ]),
    ).toThrow(DuplicateJumpBridgeError);
  });
});
