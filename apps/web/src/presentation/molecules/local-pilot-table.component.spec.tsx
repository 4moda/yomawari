import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { LocalPilotDto } from "@yomawari/shared/local";
import { I18nProvider } from "../providers/i18n.provider";
import { LocalPilotTable } from "./local-pilot-table.component";

const hunter: LocalPilotDto = {
  name: "Pilot Alpha",
  characterId: 91000010,
  corporationId: 98000010,
  allianceId: 99000010,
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

const unknownPilot: LocalPilotDto = {
  name: "Pilot Bravo",
  characterId: null,
  corporationId: null,
  allianceId: null,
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

describe("LocalPilotTable", () => {
  it("shows an empty message when there are no pilots", () => {
    render(<LocalPilotTable pilots={[]} />, { wrapper: I18nProvider });

    expect(screen.getByText("No pilots found in the clipboard text.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders pilot rows with relation, classification, combat record, and localized reasons", () => {
    render(<LocalPilotTable pilots={[hunter, unknownPilot]} />, { wrapper: I18nProvider });

    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByRole("rowheader", { name: "Pilot Alpha" })).toBeTruthy();
    expect(screen.getByText("Hostile")).toBeTruthy();
    expect(screen.getByText("Hunter")).toBeTruthy();
    expect(screen.getByText("210 / 15")).toBeTruthy();
    expect(screen.getByText("3 in 72h")).toBeTruthy();
    expect(screen.getByText("Hostile standing, High kill ratio, Recent PvP kills")).toBeTruthy();

    expect(screen.getByRole("rowheader", { name: "Pilot Bravo" })).toBeTruthy();
    expect(screen.getByText("Neutral")).toBeTruthy();
    expect(screen.getByText("Unknown")).toBeTruthy();
  });
});
