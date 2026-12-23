import type { SystemKillDto } from "@yomawari/shared/activity";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { SystemKillList } from "./system-kill-list.component";

const kill: SystemKillDto = {
  killmailId: 140000001,
  occurredAt: "2026-12-12T11:55:00.000Z",
  systemId: 30000142,
  victim: {
    characterId: 91000001,
    name: "Some Pilot",
    corporationId: 98000001,
    corporationName: "Some Corp",
    allianceId: 99000001,
    allianceName: "Some Alliance",
    ticker: "SOME",
    shipTypeId: 587,
    shipGroupId: 25,
    shipName: "Rifter",
    standing: "terrible",
  },
  attackers: {
    playerCount: 3,
    friendlyCount: 0,
    ships: [{ shipTypeId: 603, shipGroupId: 25, shipName: "Merlin", count: 3, friendlyCount: 0 }],
    pilots: [],
  },
  totalValue: 1_234_000_000,
  pod: null,
};

const pod = {
  killmailId: 140000002,
  occurredAt: "2026-12-12T11:58:00.000Z",
  totalValue: 20_000,
};

const NOW = Date.parse("2026-12-12T12:00:00.000Z");

function show(kills: SystemKillDto[], clockOffset = 0) {
  render(<SystemKillList kills={kills} clockOffset={clockOffset} />, {
    wrapper: I18nProvider,
  });
  return screen.getAllByRole("listitem");
}

describe("SystemKillList", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows one line with the label, names, attackers, value and age", () => {
    const [row] = show([kill]);

    expect(row?.textContent).toBe("KillRifterSome Pilot [SOME]1.2B5mAttackers×3");
    expect(screen.getByText("5m").title).toBe("Dec 12, 11:55 EVE");
  });

  it("shows the victim's ship, face and ship class", () => {
    const [row] = show([kill]);

    expect([...(row?.querySelectorAll("img") ?? [])].map((i) => i.getAttribute("src"))).toEqual([
      "https://images.evetech.net/types/587/render?size=64",
      "https://images.evetech.net/characters/91000001/portrait?size=64",
    ]);
    expect(row?.querySelector("[data-ship-class='frigate']")).toBeTruthy();
  });

  it("pins the card of one kill at a time", () => {
    show([kill, { ...kill, killmailId: 7 }]);
    const buttons = screen.getAllByRole("button", { name: "Attackers (3): Merlin ×3" });
    const expanded = () => buttons.map((button) => button.getAttribute("aria-expanded"));

    act(() => buttons[0]?.click());
    expect(expanded()).toEqual(["true", "false"]);
    act(() => buttons[1]?.click());
    expect(expanded()).toEqual(["false", "true"]);
    act(() => buttons[1]?.click());
    expect(expanded()).toEqual(["false", "false"]);
  });

  it("marks the pod beside the ship, and counts the age from it", () => {
    const [row] = show([{ ...kill, pod }]);

    expect(row?.textContent).toContain("Rifter+ pod 20K");
    expect(screen.getByRole("link", { name: /^Pod lost too at 11:58 EVE/ })).toBeTruthy();
    expect(screen.getByText("2m").title).toBe("Dec 12, 11:58 EVE");
  });

  it("labels each kill by the standing towards its victim", () => {
    show([{ ...kill, victim: { ...kill.victim, standing: "friendly" } }]);

    expect(screen.getByText("Loss")).toBeTruthy();
  });

  it("lets the ages go on while the list stays on screen", () => {
    show([kill]);

    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });

    expect(screen.getByText("7m")).toBeTruthy();
  });

  it("counts by the server's clock when this computer's is wrong", () => {
    vi.setSystemTime(NOW + 10 * 60_000);
    show([kill], 10 * 60_000);

    expect(screen.getByText("5m")).toBeTruthy();
  });

  it("links to the kill, the pilot, the ship and the alliance on zKillboard", () => {
    const [row] = show([kill]);

    // Those for keys and readers; the pictures and the name are the pointer's second way there.
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "https://zkillboard.com/kill/140000001/",
      "https://zkillboard.com/character/91000001/",
      "https://zkillboard.com/ship/587/",
      "https://zkillboard.com/alliance/99000001/",
    ]);
    for (const link of row?.querySelectorAll("a") ?? []) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("names the corporation while no ticker is known, and copes without pictures", () => {
    const nameless = {
      ...kill,
      victim: {
        ...kill.victim,
        shipTypeId: null,
        shipGroupId: null,
        shipName: null,
        characterId: null,
        name: null,
        allianceId: null,
        allianceName: null,
        ticker: null,
      },
    };
    const [corpOnly, old] = show([
      { ...nameless, occurredAt: "2026-12-12T09:00:00.000Z" },
      { ...nameless, killmailId: 2, occurredAt: "2026-12-10T09:00:00.000Z" },
    ]);

    expect(corpOnly?.querySelector("img")).toBeNull();
    expect(corpOnly?.textContent).toBe("Kill??Unknown ship[Some Corp]1.2B3hAttackers×3");
    expect(old?.textContent).toContain("2d");
  });
});
