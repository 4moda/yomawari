import { describe, expect, it } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { toKillmail, zkbKillEntrySchema } from "./zkillboard.client";

const FETCHED = new Date("2026-12-08T12:00:00Z");
const NOBODY = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

describe("zKillboard killmail translation", () => {
  it("translates ESI fields and zkb metadata, reading 0 as no one", () => {
    const entry = zkbKillEntrySchema.parse({
      killmail_id: 1001,
      solar_system_id: 30004759,
      killmail_time: "2026-12-08T11:45:00Z",
      victim: {
        character_id: 90000001,
        corporation_id: 98000001,
        alliance_id: 99000001,
        ship_type_id: 603,
      },
      attackers: [
        { character_id: 90000002, corporation_id: 98000002, alliance_id: 0, ship_type_id: 22456 },
      ],
      zkb: { locationID: 40009082, hash: "abc123", totalValue: 12_345_678.9, npc: false },
    });

    expect(toKillmail(entry, 30004759, FETCHED)).toEqual(
      createKillmail({
        id: 1001,
        occurredAt: new Date("2026-12-08T11:45:00Z"),
        systemId: toSystemId(30004759),
        victim: {
          characterId: toCharacterId(90000001),
          corporationId: 98000001,
          allianceId: 99000001,
          shipTypeId: 603,
          shipGroupId: null,
        },
        attackers: [
          {
            characterId: toCharacterId(90000002),
            corporationId: 98000002,
            allianceId: null,
            shipTypeId: 22456,
            shipGroupId: null,
          },
        ],
        totalValue: 12_345_678.9,
      }),
    );
  });

  it("fills what is missing", () => {
    const entry = zkbKillEntrySchema.parse({ killmail_id: 1003 });

    expect(toKillmail(entry, 30000142, FETCHED)).toEqual(
      createKillmail({
        id: 1003,
        occurredAt: FETCHED,
        systemId: 30000142,
        victim: NOBODY,
        attackers: [],
        totalValue: 0,
      }),
    );
  });

  it("accepts the location 0 of an abyssal kill", () => {
    const entry = { killmail_id: 1004, zkb: { locationID: 0 } };
    expect(zkbKillEntrySchema.safeParse(entry).success).toBe(true);
  });

  it("puts the attacker who dealt the final blow first", () => {
    const entry = zkbKillEntrySchema.parse({
      killmail_id: 1,
      attackers: [{ ship_type_id: 587 }, { ship_type_id: 603, final_blow: true }],
    });

    expect(toKillmail(entry, 30000142, FETCHED).attackers.map((a) => a.shipTypeId)).toEqual([
      603, 587,
    ]);
  });

  it("refuses an entry without a killmail id", () => {
    expect(zkbKillEntrySchema.safeParse({ killmail_id: "x" }).success).toBe(false);
  });
});
