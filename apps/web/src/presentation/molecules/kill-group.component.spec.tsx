import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { KillRecord, ReportPilot } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { KillGroup } from "./kill-group.component";

const pilot = (characterId: number, name: string): ReportPilot => ({
  characterId,
  name,
  corporationId: 98000001,
  corporationName: "Some Corporation",
  allianceId: 99000001,
  allianceName: "Some Alliance",
  ticker: "SOME",
  shipTypeId: 587,
  shipGroupId: 25,
  shipName: "Rifter",
  link: "https://zkillboard.com/kill/7/",
  seenAt: 0,
});
const kill: KillRecord = {
  killmailId: 7,
  systemId: 30000142,
  at: 0,
  victim: { ...pilot(1, "Victim"), standing: "friendly" },
  attackers: {
    at: 0,
    count: 2,
    friendlyCount: 0,
    ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 2 }],
    pilots: [pilot(2, "First"), pilot(3, "Second")],
  },
};
const show = (value: KillRecord | KillRecord[]) =>
  render(
    <ul>
      <KillGroup kills={[value].flat()} now={2 * 60_000} />
    </ul>,
    { wrapper: I18nProvider },
  ).container.textContent;

describe("KillGroup", () => {
  it("shows the labelled victim first, then who did it", () => {
    expect(show(kill)).toBe("RifterVictimSOMELoss2mbyRifterFirstSOMERifterSecondSOME");
    expect(screen.getByRole("link", { name: /Victim.*zKillboard/ })).toBeTruthy();
  });

  it("names two of many and sums up the rest by ship", () => {
    const attackers = {
      at: 0,
      count: 12,
      friendlyCount: 0,
      ships: [
        { shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 9 },
        { shipTypeId: 2, shipGroupId: 26, shipName: null, count: 3 },
      ],
      pilots: [pilot(2, "First"), pilot(3, "Second"), pilot(4, "Third")],
    };

    const short = show({ ...kill, attackers });

    expect(short).toContain("+10 more: Rifter ×7, Unknown ship ×3");
    expect(short).not.toContain("Third");
  });

  it("says when NPCs did it, and calls a stranger's loss a kill", () => {
    const text = show({
      ...kill,
      victim: { ...kill.victim, standing: "neutral" },
      attackers: { at: 0, count: 0, friendlyCount: 0, ships: [], pilots: [] },
    });

    expect(text).toContain("Kill");
    expect(text).toContain("by NPCs");
  });

  it("lists each victim of a fight, newest first, and their attackers once", () => {
    const second: KillRecord = {
      ...kill,
      killmailId: 8,
      at: -60_000,
      victim: { ...pilot(4, "Other Victim"), standing: "terrible" },
    };

    const text = show([kill, second]);

    expect(text).toBe(
      "RifterVictimSOMELoss2mRifterOther VictimSOMEKill3mbyRifterFirstSOMERifterSecondSOME",
    );
  });

  it("draws nothing for no kills", () => {
    expect(show([])).toBe("");
  });

  it("marks a friend among those who did it, in the rows and in the sum", () => {
    const attackers = {
      at: 0,
      count: 4,
      friendlyCount: 2,
      ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 4 }],
      pilots: [pilot(2, "First"), { ...pilot(3, "Second"), friendly: true }],
    };

    const text = show({ ...kill, attackers });

    expect(text).toContain("SecondSOMEFriend");
    expect(text).not.toContain("FirstSOMEFriend");
    expect(text).toContain("+2 more: Rifter ×2 · 1 of them a friend");
  });
});
