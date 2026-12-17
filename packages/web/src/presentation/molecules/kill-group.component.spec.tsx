import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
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
  pod: null,
  victim: { ...pilot(1, "Victim"), standing: "friendly" },
  attackers: {
    at: 0,
    count: 2,
    friendlyCount: 0,
    ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 2 }],
    pilots: [pilot(2, "First"), pilot(3, "Second")],
  },
};
const show = (value: KillRecord | KillRecord[], expandable = false) =>
  render(
    <ul>
      <KillGroup kills={[value].flat()} expandable={expandable} />
    </ul>,
    { wrapper: I18nProvider },
  ).container.textContent;

beforeEach(() => {
  vi.setSystemTime(2 * 60_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("KillGroup", () => {
  it("shows the labelled victim first, then who did it", () => {
    expect(show(kill)).toBe("RifterVictim [SOME]Loss2:00byRifterFirst [SOME]RifterSecond [SOME]");
    expect(screen.getByRole("link", { name: /^Killmail of Victim's (kill|loss)/ })).toBeTruthy();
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
      "RifterVictim [SOME]Loss2:00RifterOther Victim [SOME]Kill3:00byRifterFirst [SOME]RifterSecond [SOME]",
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

    expect(text).toContain("Second [SOME]Friend");
    expect(text).not.toContain("First [SOME]Friend");
    expect(text).toContain("+2 more: Rifter ×2 · 1 of them a friend");
  });

  const allFriends = {
    at: 0,
    count: 2,
    friendlyCount: 2,
    ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 2 }],
    pilots: [
      { ...pilot(2, "First"), friendly: true },
      { ...pilot(3, "Second"), friendly: true },
    ],
  };

  it("sums up attackers who are all friends in one line, which opens to their rows", () => {
    const text = show({ ...kill, attackers: allFriends }, true);

    expect(text).toContain("by×22 friends[SOME]");
    expect(text).not.toContain("First");
    const line = screen.getByRole("button", { name: /2 friends/ });
    expect(line.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(line);
    expect(line.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("First")).toBeTruthy();
    expect(screen.getByText("Second")).toBeTruthy();
  });

  it("leaves the line shut where nothing can be clicked", () => {
    expect(show({ ...kill, attackers: allFriends })).toContain("2 friends");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names a ticker only when all of them are known to share it", () => {
    const other = { ...pilot(3, "Second"), friendly: true, ticker: "ELSE" };
    const mixed = { ...allFriends, pilots: [{ ...pilot(2, "First"), friendly: true }, other] };
    const unlisted = { ...allFriends, count: 9, friendlyCount: 9 };

    expect(show({ ...kill, attackers: mixed })).toMatch(/2 friends$/);
    expect(show({ ...kill, attackers: unlisted })).toMatch(/9 friends$/);
  });
});
