import { describe, expect, it } from "vitest";
import { createKillmail, type KillmailInput } from "./killmail.entity";
import { recentPresence, type SystemPresence } from "./recent-presence.service";

const A = 30000142;
const B = 30002813;
const NOON = Date.parse("2026-12-12T12:00:00Z");
const RIFTER = 587;
const SABRE = 22456;
const NPC = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: 1234,
  shipGroupId: null,
};
const pilot = (characterId: number, shipTypeId: number | null = SABRE) => ({
  ...NPC,
  characterId,
  shipTypeId,
});

function kill(
  id: number,
  systemId: number,
  minutesAgo: number,
  attackers: KillmailInput["attackers"],
  victim: KillmailInput["victim"] = NPC,
) {
  return createKillmail({
    id,
    occurredAt: new Date(NOON - minutesAgo * 60_000),
    systemId,
    victim,
    attackers,
    totalValue: 0,
  });
}

/** Per system: who is listed as attacker and as loss. */
const who = (systems: readonly SystemPresence[]) =>
  systems.map((s) => ({
    system: s.systemId,
    attackers: s.attackers.map((p) => p.characterId),
    losses: s.losses.map((p) => p.characterId),
  }));

describe("recentPresence", () => {
  it("counts a pilot seen in A and then in B only in B, and leaves A out", () => {
    const result = recentPresence([kill(1, A, 8, [pilot(91)]), kill(2, B, 3, [pilot(91)])]);

    expect(who(result)).toEqual([{ system: B, attackers: [91], losses: [] }]);
  });

  it("lists a pilot who attacked in A and was then killed in B as a loss in B", () => {
    const result = recentPresence([
      kill(1, A, 8, [pilot(91), pilot(92)]),
      kill(2, B, 3, [pilot(94)], pilot(91, RIFTER)),
    ]);

    expect(who(result)).toEqual([
      { system: B, attackers: [94], losses: [91] },
      { system: A, attackers: [92], losses: [] },
    ]);
    expect(result[0]?.losses[0]?.shipTypeId).toBe(RIFTER);
    expect(result[0]?.latestLossAt).toEqual(new Date(NOON - 3 * 60_000));
    expect(result[1]?.latestLossAt).toBeNull();
  });

  it("counts an attack over a loss of the same time, and a later attack over a loss", () => {
    const result = recentPresence([
      kill(1, A, 5, [pilot(92)], pilot(91)),
      kill(2, A, 5, [pilot(91)], pilot(92)),
      kill(3, A, 8, [NPC], pilot(93)),
      kill(4, A, 2, [pilot(93)]),
    ]);

    expect(who(result)).toEqual([{ system: A, attackers: [93, 91, 92], losses: [] }]);
  });

  it("keeps the players and the kill of a gang when an NPC-only kill is newer", () => {
    const [system] = recentPresence([kill(1, A, 8, [pilot(91), pilot(92)]), kill(2, A, 1, [NPC])]);

    expect(system).toMatchObject({
      killCount: 1,
      newestKillAt: new Date(NOON - 8 * 60_000),
    });
    expect(system?.kill.id).toBe(1);
    expect(system?.attackers).toHaveLength(2);
  });

  it("shows no loss to NPCs alone, but no longer counts that player where they attacked", () => {
    const result = recentPresence([
      kill(1, A, 8, [pilot(91), pilot(92)]),
      kill(2, B, 3, [NPC], pilot(91, RIFTER)),
    ]);

    expect(who(result)).toEqual([{ system: A, attackers: [92], losses: [] }]);
  });

  it("takes the newest known ship of the same system", () => {
    const [system] = recentPresence([
      kill(1, A, 10, [pilot(91, RIFTER), pilot(92, RIFTER)]),
      kill(2, A, 5, [pilot(91, SABRE), pilot(92, null)]),
    ]);

    expect(system?.attackers.map((p) => p.shipTypeId)).toEqual([SABRE, RIFTER]);
    expect(system?.attackers[0]).toMatchObject({
      killmailId: 2,
      seenAt: new Date(NOON - 5 * 60_000),
    });
  });

  it("leaves out a system with no players", () => {
    expect(recentPresence([kill(1, A, 1, [NPC])])).toEqual([]);
  });
});

describe("recentPresence capsules", () => {
  const CAPSULE = 670;

  it("shows the ship lost before the capsule in the same system", () => {
    const [system] = recentPresence([
      kill(1, A, 9, [pilot(94)], pilot(91, SABRE)),
      // NPCs finished the pod of a ship that a player killed.
      kill(2, A, 6, [pilot(94)], pilot(91, RIFTER)),
      kill(3, A, 5, [NPC], pilot(91, CAPSULE)),
    ]);

    expect(system?.losses).toMatchObject([
      { shipTypeId: RIFTER, killmailId: 2, seenAt: new Date(NOON - 5 * 60_000) },
    ]);
  });

  it("keeps the capsule when the ship was lost elsewhere", () => {
    const [system] = recentPresence([
      kill(1, A, 9, [NPC], pilot(91, RIFTER)),
      kill(2, B, 5, [pilot(94)], pilot(91, CAPSULE)),
    ]);

    expect(system?.losses).toMatchObject([{ shipTypeId: CAPSULE }]);
  });
});
