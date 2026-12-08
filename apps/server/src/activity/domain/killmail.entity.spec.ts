import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createKillmail, type KillmailParticipantInput } from "./killmail.entity";

const VICTIM: KillmailParticipantInput = {
  characterId: 90000001,
  corporationId: 98000001,
  allianceId: 99000001,
  shipTypeId: 603,
  shipGroupId: 25,
};

const ATTACKER: KillmailParticipantInput = {
  characterId: 90000002,
  corporationId: 98000002,
  allianceId: null,
  shipTypeId: 22456,
  shipGroupId: 541,
};

const NPC_PARTICIPANT: KillmailParticipantInput = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

describe("createKillmail", () => {
  it("creates a deeply frozen Killmail with cloned occurredAt and branded IDs", () => {
    const occurredAt = new Date("2026-12-08T12:00:00Z");
    const killmail = createKillmail({
      id: 123456789,
      occurredAt,
      systemId: 30000142,
      victim: VICTIM,
      attackers: [ATTACKER, NPC_PARTICIPANT],
      totalValue: 42_500_000.5,
    });

    // Mutating the original Date does not affect the entity.
    occurredAt.setUTCFullYear(2000);

    expect(killmail).toEqual({
      id: 123456789,
      occurredAt: new Date("2026-12-08T12:00:00Z"),
      systemId: toSystemId(30000142),
      victim: {
        characterId: toCharacterId(90000001),
        corporationId: 98000001,
        allianceId: 99000001,
        shipTypeId: 603,
        shipGroupId: 25,
      },
      attackers: [
        {
          characterId: toCharacterId(90000002),
          corporationId: 98000002,
          allianceId: null,
          shipTypeId: 22456,
          shipGroupId: 541,
        },
        NPC_PARTICIPANT,
      ],
      totalValue: 42_500_000.5,
    });
    expect(Object.isFrozen(killmail)).toBe(true);
    expect(Object.isFrozen(killmail.victim)).toBe(true);
    expect(Object.isFrozen(killmail.attackers)).toBe(true);
    expect(Object.isFrozen(killmail.attackers[0])).toBe(true);
  });

  it("allows empty attackers and zero totalValue", () => {
    const killmail = createKillmail({
      id: 1,
      occurredAt: new Date("2026-12-08T12:00:00Z"),
      systemId: 30000142,
      victim: NPC_PARTICIPANT,
      attackers: [],
      totalValue: 0,
    });

    expect(killmail.attackers).toEqual([]);
    expect(killmail.totalValue).toBe(0);
  });

  it("rejects invalid ids, dates, totalValue, and participant ids", () => {
    const base = {
      id: 100,
      occurredAt: new Date("2026-12-08T12:00:00Z"),
      systemId: 30000142,
      victim: VICTIM,
      attackers: [ATTACKER],
      totalValue: 1000,
    };

    expect(() => createKillmail({ ...base, id: 0 })).toThrow(RangeError);
    expect(() => createKillmail({ ...base, id: -1 })).toThrow(RangeError);
    expect(() => createKillmail({ ...base, id: 1.5 })).toThrow(RangeError);
    expect(() => createKillmail({ ...base, occurredAt: new Date(Number.NaN) })).toThrow(RangeError);
    expect(() => createKillmail({ ...base, systemId: 0 })).toThrow(RangeError);
    expect(() => createKillmail({ ...base, totalValue: -1 })).toThrow(RangeError);
    expect(() => createKillmail({ ...base, totalValue: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    );
    expect(() => createKillmail({ ...base, totalValue: Number.NaN })).toThrow(RangeError);
    expect(() => createKillmail({ ...base, victim: { ...VICTIM, characterId: 0 } })).toThrow(
      RangeError,
    );
    expect(() => createKillmail({ ...base, victim: { ...VICTIM, corporationId: -2 } })).toThrow(
      RangeError,
    );
    expect(() =>
      createKillmail({ ...base, attackers: [{ ...ATTACKER, shipGroupId: 1.2 }] }),
    ).toThrow(RangeError);
  });
});
