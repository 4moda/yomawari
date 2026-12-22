import { describe, expect, it } from "vitest";
import { toOwnerId } from "../shared-kernel/owner-id.value";
import { toSystemId } from "../shared-kernel/system-id.value";
import {
  InvalidAnsiblexCandidateError,
  parseAnsiblexStructureName,
  resolveAnsiblexPairs,
} from "./ansiblex-candidate.service";
import { SelfLoopError } from "./connection.value";
import {
  createJumpBridgeSet,
  DuplicateJumpBridgeError,
  WormholeJumpBridgeError,
} from "./jump-bridge-set.entity";
import { JumpGraph, UnknownSystemError } from "./jump-graph.service";
import { createSolarSystem } from "./solar-system.entity";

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

const owner = toOwnerId("character:90000001");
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

describe("parseAnsiblexStructureName", () => {
  it("parses valid structure names with or without a trailing label", () => {
    expect(parseAnsiblexStructureName("1DQ1-A » Perimeter")).toEqual({
      originName: "1DQ1-A",
      destinationName: "Perimeter",
    });
    expect(parseAnsiblexStructureName("1DQ1-A » Perimeter - Beacon name")).toEqual({
      originName: "1DQ1-A",
      destinationName: "Perimeter",
    });
    expect(parseAnsiblexStructureName("1DQ1-A » Perimeter - Beacon - North")).toEqual({
      originName: "1DQ1-A",
      destinationName: "Perimeter",
    });
    expect(parseAnsiblexStructureName("  Jita  »  Perimeter  - Beacon")).toEqual({
      originName: "Jita",
      destinationName: "Perimeter",
    });
  });

  it.each([
    ["empty string", ""],
    ["missing separator", "1DQ1-A - Perimeter"],
    ["ascii arrow instead of guillemet", "1DQ1-A -> Perimeter"],
    ["multiple separators", "1DQ1-A » Perimeter » Jita"],
    ["empty origin", " » Perimeter"],
    ["empty destination", "1DQ1-A » "],
    ["empty destination before label", "1DQ1-A »  - Beacon"],
  ])("returns null for %s", (_label, name) => {
    expect(parseAnsiblexStructureName(name)).toBeNull();
  });
});

describe("resolveAnsiblexPairs", () => {
  it("returns an empty array for an empty candidate list", () => {
    expect(resolveAnsiblexPairs([], graph)).toEqual([]);
  });

  it("resolves valid candidates case-insensitively and normalizes from < to", () => {
    const pairs = resolveAnsiblexPairs(
      [
        { systemId: delve, name: "1dq1-a » perimeter - Beacon name" },
        { systemId: jita, name: "JITA » 1DQ1-A" },
      ],
      graph,
    );

    expect(pairs).toEqual([
      { from: perimeter, to: delve },
      { from: jita, to: delve },
    ]);
  });

  it("deduplicates reverse and same-direction pairs, unlike manual createJumpBridgeSet", () => {
    const synced = resolveAnsiblexPairs(
      [
        { systemId: delve, name: "1DQ1-A » Perimeter - Beacon A" },
        { systemId: perimeter, name: "Perimeter » 1DQ1-A" },
        { systemId: delve, name: "1DQ1-A » Perimeter - Beacon B" },
      ],
      graph,
    );
    expect(synced).toEqual([{ from: perimeter, to: delve }]);
    expect(createJumpBridgeSet(owner, synced, graph).bridges).toEqual([
      { from: perimeter, to: delve, kind: "jumpBridge" },
    ]);

    expect(() =>
      createJumpBridgeSet(
        owner,
        [
          { from: delve, to: perimeter },
          { from: perimeter, to: delve },
        ],
        graph,
      ),
    ).toThrow(DuplicateJumpBridgeError);
  });

  it("rejects malformed structure names", () => {
    expect(() =>
      resolveAnsiblexPairs([{ systemId: delve, name: "1DQ1-A - Perimeter" }], graph),
    ).toThrow(InvalidAnsiblexCandidateError);
    try {
      resolveAnsiblexPairs([{ systemId: delve, name: "1DQ1-A » Perimeter » Jita" }], graph);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidAnsiblexCandidateError);
      expect((error as InvalidAnsiblexCandidateError).reason).toBe("malformedName");
    }
  });

  it("rejects origin mismatch when the structure name disagrees with its system id", () => {
    try {
      resolveAnsiblexPairs([{ systemId: delve, name: "Jita » Perimeter" }], graph);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidAnsiblexCandidateError);
      expect((error as InvalidAnsiblexCandidateError).reason).toBe("originMismatch");
    }
  });

  it("rejects unknown destination system names", () => {
    try {
      resolveAnsiblexPairs([{ systemId: delve, name: "1DQ1-A » NoSuchSystem - Beacon" }], graph);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidAnsiblexCandidateError);
      expect((error as InvalidAnsiblexCandidateError).reason).toBe("unknownDestination");
    }
  });

  it("rejects unknown or invalid origin system ids", () => {
    expect(() =>
      resolveAnsiblexPairs([{ systemId: 30009999, name: "1DQ1-A » Perimeter" }], graph),
    ).toThrow(UnknownSystemError);
    expect(() =>
      resolveAnsiblexPairs([{ systemId: 0, name: "1DQ1-A » Perimeter" }], graph),
    ).toThrow(RangeError);
    expect(() =>
      resolveAnsiblexPairs([{ systemId: 1.5, name: "1DQ1-A » Perimeter" }], graph),
    ).toThrow(RangeError);
  });

  it("rejects self-links with SelfLoopError", () => {
    expect(() =>
      resolveAnsiblexPairs([{ systemId: delve, name: "1DQ1-A » 1DQ1-A - Loop" }], graph),
    ).toThrow(SelfLoopError);
  });

  it("leaves wormhole rejection to createJumpBridgeSet instead of duplicating it", () => {
    const pairs = resolveAnsiblexPairs([{ systemId: delve, name: "1DQ1-A » Thera" }], graph);
    expect(pairs).toEqual([{ from: delve, to: thera }]);
    expect(() => createJumpBridgeSet(owner, pairs, graph)).toThrow(WormholeJumpBridgeError);
  });
});
