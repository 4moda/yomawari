import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { LocalPilotDto } from "@yomawari/shared/local";
import { I18nProvider } from "../providers/i18n.provider";
import { LocalPilotTable } from "./local-pilot-table.component";

const hunter: LocalPilotDto = {
  name: "Pilot Alpha",
  characterId: 91000010,
  corporationId: 98000010,
  allianceId: 99000010,
  corporationName: "Some Corp",
  allianceName: "Some Alliance",
  ticker: "SOME",
  securityStatus: -4.2,
  birthday: "2018-04-12T00:00:00.000Z",
  isNpcCorp: false,
  kills: 210,
  losses: 15,
  recentKillCount72h: 3,
  relation: "hostile",
  classification: "hunter",
  reasons: ["hostileStanding", "highKillRatio", "recentKills"],
};

const unresolved: LocalPilotDto = {
  name: "Pilot Bravo",
  characterId: null,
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
  relation: "neutral",
  classification: "unknown",
  reasons: [],
};

const friend: LocalPilotDto = { ...unresolved, name: "Pilot Charlie", relation: "friendly" };

const show = (pilots: readonly LocalPilotDto[]) =>
  render(<LocalPilotTable pilots={pilots} />, { wrapper: I18nProvider });

describe("LocalPilotTable", () => {
  it("shows an empty message when there are no pilots", () => {
    show([]);

    expect(screen.getByText("No pilots found in the clipboard text.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it('renders a row each: standing, "Name [TICKER]", tag, record and recent kills', () => {
    show([hunter, unresolved]);

    const [, first, second] = screen.getAllByRole("row");
    expect(first?.textContent).toBe("Pilot Alpha [SOME]Hunter210 / 153");
    expect(second?.textContent).toBe("PPilot Bravo?——"); // "P" stands in for the portrait
    expect(screen.getByRole("img", { name: "Hostile" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Neutral" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Pilot Alpha/ })).toBeTruthy();
    // No link for a name that could not be resolved.
    expect(screen.queryByRole("link", { name: /Pilot Bravo/ })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Kill / Loss" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "72h" })).toBeTruthy();
  });

  it("tells the reasons on hover, and under the row when opened", () => {
    show([hunter, unresolved]);
    const reasons = "Hostile standing, High kill ratio, Recent PvP kills";

    expect(screen.getByTitle(reasons)).toBeTruthy();
    expect(screen.queryByText(reasons)).toBeNull();
    const why = screen.getByRole("button", { name: "Why Pilot Alpha" });
    expect(screen.queryByRole("button", { name: "Why Pilot Bravo" })).toBeNull();

    fireEvent.click(why);
    expect(why.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(reasons)).toBeTruthy();

    fireEvent.click(why);
    expect(screen.queryByText(reasons)).toBeNull();
  });

  it("folds friends into one line, which opens", () => {
    show([hunter, friend]);

    expect(screen.queryByText("Pilot Charlie")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 friendly pilot" }));

    expect(screen.getByText("Pilot Charlie")).toBeTruthy();
  });
});
