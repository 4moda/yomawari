import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import type { KillRecord, ReportPilot } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { KillLine } from "./kill-line.component";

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
    ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 2, friendlyCount: 0 }],
    pilots: [pilot(2, "First"), pilot(3, "Second")],
  },
};
const show = (value: KillRecord, expandable = false) =>
  render(
    <ul>
      <KillLine kill={value} expandable={expandable} />
    </ul>,
    { wrapper: I18nProvider },
  ).container.textContent;

beforeEach(() => {
  vi.setSystemTime(2 * 60_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("KillLine", () => {
  it("tells what came of it, and leaves who did it to the rows above", () => {
    expect(show(kill)).toBe("LossRifterVictim [SOME]2:00");
    expect(screen.getByRole("link", { name: /^Killmail of Victim's (kill|loss)/ })).toBeTruthy();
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

  it("tells only the number of the friends among those who did it", () => {
    const attackers = {
      at: 0,
      count: 4,
      friendlyCount: 2,
      ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 4, friendlyCount: 2 }],
      pilots: [pilot(2, "First"), { ...pilot(3, "Second"), friendly: true }],
    };

    const text = show({ ...kill, attackers });

    expect(text).toBe("LossRifterVictim [SOME]with 2 friends2:00");
  });

  const allFriends = {
    at: 0,
    count: 2,
    friendlyCount: 2,
    ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 2, friendlyCount: 0 }],
    pilots: [
      { ...pilot(2, "First"), friendly: true },
      { ...pilot(3, "Second"), friendly: true },
    ],
  };

  it("says so when friends did it alone, which opens to their rows", () => {
    const text = show({ ...kill, attackers: allFriends }, true);

    expect(text).toBe("LossRifterVictim [SOME]by 2 friends2:00");
    expect(text).not.toContain("First");
    const line = screen.getByRole("button", { name: /2 friends/ });
    expect(line.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(line);
    expect(line.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("First")).toBeTruthy();
    expect(screen.getByText("Second")).toBeTruthy();
    expect(screen.getAllByText("Friend")).toHaveLength(2);
  });

  it("leaves the line shut where nothing can be clicked", () => {
    expect(show({ ...kill, attackers: allFriends })).toContain("2 friends");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
