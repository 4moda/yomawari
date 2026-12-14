import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { KillRecord, Report, ReportPilot } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportDetails } from "./report-details.component";

const NOW = 10_000_000;
const pilot = {
  characterId: 1,
  name: "Pilot 1",
  corporationId: null,
  corporationName: null,
  allianceId: null,
  allianceName: null,
  shipGroupId: 25,
  shipTypeId: 587,
  shipName: "Rifter",
  link: "",
} as ReportPilot;
const kills: KillRecord[] = [1, 2, 3].map((killmailId) => ({
  killmailId,
  systemId: 30000142,
  at: NOW - 120_000,
  victim: { ...pilot, standing: "neutral" },
  attackers: { at: NOW - 120_000, count: 0, ships: [], pilots: [] },
}));
const report: Report = { systemId: 30000142, enemies: null, losses: null };

function show(
  value: Report | undefined,
  shown: KillRecord[] = [],
  detailed = false,
  complete = true,
) {
  const { container } = render(
    <ReportDetails
      report={value}
      kills={shown}
      complete={complete}
      minutes={10}
      now={NOW}
      detailed={detailed}
    />,
    { wrapper: I18nProvider },
  );
  return { text: container.textContent, rows: container.querySelectorAll("a").length };
}

describe("ReportDetails", () => {
  it("shows two kills on the card, and every one when detailed", () => {
    const card = show(report, kills);

    expect(card.rows).toBe(2);
    expect(card.text).toContain("+1 more kill");
    expect(card.text).toContain("Source: zKillboard");
    expect(show(report, kills, true).rows).toBe(3);
  });

  it("shows kills also without a report on the map, as of a friend's loss", () => {
    expect(show(undefined, kills).text).not.toContain("No reports");
  });

  it("names intel as a source by itself", () => {
    const intel = { at: NOW, id: "a", count: 1, ships: [], pilots: [], notVisible: false };

    expect(show({ ...report, intel }).text).toContain("Source: intel channels");
  });

  it("does not claim there is no report while the reports are not all in", () => {
    const { text } = show(undefined, [], false, false);

    expect(text).toContain("still coming in");
    expect(text).not.toContain("No reports");
  });

  it("does not call a system without a report safe", () => {
    expect(show(undefined).text).toBe(
      "No reports in the last 10 minutes.This does not mean the system is safe.",
    );
  });
});
