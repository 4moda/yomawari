import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { matchActiveGangs, type LocalActiveGang } from "./gang-matcher.service";
import type { LocalPilotAssessment, LocalRelation } from "./local-assessment.value";

function pilot(name: string, id: number | null, relation: LocalRelation): LocalPilotAssessment {
  return {
    name,
    characterId: id === null ? null : toCharacterId(id),
    corporationId: null,
    allianceId: null,
    corporationName: null,
    allianceName: null,
    ticker: null,
    securityStatus: null,
    birthday: null,
    isNpcCorp: null,
    kills: null,
    losses: null,
    recentKillCount72h: null,
    relation,
    classification: "unknown",
    reasons: [],
  };
}

const facts = {
  memberCount: 3,
  lastSystemId: toSystemId(30000142),
  lastSystemName: "Jita",
  lastSeenAt: new Date("2026-12-08T11:00:00Z"),
  lastSource: "killmail" as const,
  capabilities: ["interdictor" as const],
  confidence: 0.5,
};
const gang = (id: string, members: number[]): LocalActiveGang => ({
  ...facts,
  id,
  members: members.map(toCharacterId),
});

describe("matchActiveGangs", () => {
  it("matches non-friendly pilots to their gang, names sorted, leaving other gangs out", () => {
    const pilots = [
      pilot("Zed", 1, "neutral"),
      pilot("Amy", 2, "hostile"),
      pilot("Friend", 3, "friendly"),
      pilot("Ghost", null, "neutral"),
    ];

    expect(matchActiveGangs(pilots, [gang("gang-1", [1, 2, 3]), gang("gang-9", [9])])).toEqual([
      { ...facts, gangId: "gang-1", matchedNames: ["Amy", "Zed"] },
    ]);
  });

  it("matches nothing without gangs or without non-friendly pilots", () => {
    expect(matchActiveGangs([pilot("Zed", 1, "neutral")], [])).toEqual([]);
    expect(matchActiveGangs([pilot("Friend", 1, "friendly")], [gang("gang-1", [1])])).toEqual([]);
  });
});
