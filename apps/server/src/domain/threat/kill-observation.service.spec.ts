import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { observationOfKill, playerShipTypeIds, type GangKill } from "./kill-observation.service";

const AT = new Date("2026-12-12T00:00:00Z");
const attacker = (characterId: number | null, shipTypeId: number | null) => ({
  characterId: characterId === null ? null : toCharacterId(characterId),
  corporationId: null,
  allianceId: null,
  shipTypeId,
});
const kill: GangKill = {
  systemId: toSystemId(30000142),
  occurredAt: AT,
  attackers: [
    attacker(1, 100),
    attacker(2, 200),
    attacker(3, 300),
    attacker(4, null),
    attacker(null, 900),
    attacker(5, 100),
  ],
};

describe("playerShipTypeIds", () => {
  it("gives each ship type flown by a player once, leaving out NPCs", () => {
    expect(playerShipTypeIds([kill, kill])).toEqual([100, 200, 300]);
  });
});

describe("observationOfKill", () => {
  it("takes the players as members, and the high-threat roles of their ships", () => {
    const roleOf = vi.fn((shipTypeId: number) =>
      new Map([
        [100, "interdictor"],
        [200, "combat"],
        [900, "capital"],
      ]).get(shipTypeId),
    );

    expect(observationOfKill(kill, roleOf, () => false)).toEqual({
      systemId: 30000142,
      observedAt: AT,
      source: "killmail",
      memberIds: [1, 2, 3, 4, 5],
      capabilities: ["interdictor", "interdictor"],
    });
    expect(roleOf).not.toHaveBeenCalledWith(900);
  });

  it("leaves out friends and their ships", () => {
    const seen = observationOfKill(
      kill,
      () => "interdictor",
      ({ characterId }) => characterId !== 2,
    );

    expect(seen.memberIds).toEqual([2]);
    expect(seen.capabilities).toEqual(["interdictor"]);
  });
});
