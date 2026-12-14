import type { SystemKillDto } from "@yomawari/shared/activity";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { SystemKillList } from "./system-kill-list.component";

const kill = {
  killmailId: 140000001,
  occurredAt: "2026-12-12T11:55:00.000Z",
  victimShipName: "Rifter",
  victimName: "Some Pilot",
  victimCorporationName: "Some Corp",
  victimAllianceName: "Some Alliance",
  victimStanding: "terrible" as SystemKillDto["victimStanding"],
  attackerCount: 3,
  totalValue: 1_234_000_000,
};

function show(kills: (typeof kill)[] | Parameters<typeof SystemKillList>[0]["kills"]) {
  render(<SystemKillList kills={kills} observedAt="2026-12-12T12:00:00.000Z" />, {
    wrapper: I18nProvider,
  });
  return screen.getAllByRole("listitem").map((item) => item.textContent);
}

describe("SystemKillList", () => {
  it("shows the ship, value, victim, age, EVE time and attackers", () => {
    const [text] = show([kill]);

    expect(text).toContain("Rifter");
    expect(text).toContain("1.2B ISK");
    expect(text).toContain("Some Pilot · Some Alliance");
    expect(text).toContain("5 min. ago · Dec 12, 11:55 EVE");
    expect(text).toContain("3 attackers");
  });

  it("labels each kill by the standing towards its victim", () => {
    show([{ ...kill, victimStanding: "friendly" }]);

    expect(screen.getByText("Loss")).toBeTruthy();
  });

  it("lets the ages go on while the list stays on screen", () => {
    vi.useFakeTimers();
    show([kill]);

    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });

    expect(screen.getByRole("listitem").textContent).toContain("7 min. ago");
    vi.useRealTimers();
  });

  it("links to the kill on zKillboard in a new tab", () => {
    show([kill]);

    const link = screen.getByRole("link", { name: "Rifter on zKillboard (opens in a new tab)" });
    expect(link.getAttribute("href")).toBe("https://zkillboard.com/kill/140000001/");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("says what it can without names, and counts hours and days", () => {
    const nameless = {
      ...kill,
      victimShipName: null,
      victimName: null,
      victimAllianceName: null,
      attackerCount: 1,
    };
    const [corpOnly, old] = show([
      { ...nameless, occurredAt: "2026-12-12T09:00:00.000Z" },
      { ...nameless, killmailId: 2, occurredAt: "2026-12-10T09:00:00.000Z" },
    ]);

    expect(corpOnly).toContain("Unknown ship");
    expect(corpOnly).toContain("Some Corp");
    expect(corpOnly).toContain("3 hr. ago");
    expect(corpOnly).toContain("1 attacker");
    expect(old).toContain("2 days ago");
  });
});
