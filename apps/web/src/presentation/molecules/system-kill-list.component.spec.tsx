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
  pod: null,
};

function show(kills: (typeof kill)[] | Parameters<typeof SystemKillList>[0]["kills"]) {
  render(<SystemKillList kills={kills} observedAt="2026-12-12T12:00:00.000Z" />, {
    wrapper: I18nProvider,
  });
  // Without the row of column names.
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
}

describe("SystemKillList", () => {
  it("shows one line with the age, ship, victim, its groups, attackers and value", () => {
    const [cells] = show([kill]);

    expect(cells).toEqual([
      "5m",
      "Rifter",
      "Kill Some Pilot",
      "Some Corp · Some Alliance",
      "3",
      "1.2B",
    ]);
    expect(screen.getByText("5m").title).toBe("Dec 12, 11:55 EVE");
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Age",
      "Ship",
      "Victim",
      "Corporation · alliance",
      "Attackers",
      "ISK",
    ]);
  });

  it("marks the pod in the ship's cell, with what it was worth", () => {
    const pod = {
      killmailId: 140000002,
      occurredAt: "2026-12-12T11:56:00.000Z",
      totalValue: 20_000,
    };

    const [cells] = show([{ ...kill, pod }]);

    expect(cells?.[1]).toBe("Rifter+ pod 20K");
    expect(screen.getByRole("link", { name: /^Pod lost too at 11:56 EVE/ })).toBeTruthy();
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

    expect(screen.getByText("7m")).toBeTruthy();
    vi.useRealTimers();
  });

  it("links to the kill on zKillboard in a new tab", () => {
    show([kill]);

    const link = screen.getByRole("link", { name: "Rifter on zKillboard (opens in a new tab)" });
    expect(link.getAttribute("href")).toBe("https://zkillboard.com/kill/140000001/");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("leaves unknown names empty, and counts hours and days", () => {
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

    expect(corpOnly).toEqual(["3h", "Unknown ship", "Kill ", "Some Corp", "1", "1.2B"]);
    expect(old?.[0]).toBe("2d");
  });
});
