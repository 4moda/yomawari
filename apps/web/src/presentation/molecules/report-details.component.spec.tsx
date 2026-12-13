import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Report, ReportPilot, Sighting } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportDetails } from "./report-details.component";

const NOW = 10_000_000;
const pilot = (characterId: number) =>
  ({
    characterId,
    name: `Pilot ${String(characterId)}`,
    corporationId: null,
    corporationName: null,
    allianceId: null,
    allianceName: null,
    shipGroupId: 25,
    shipTypeId: 587,
    shipName: "Rifter",
    link: "",
  }) as ReportPilot;
const sighting = (count: number): Sighting => ({
  at: NOW - 120_000,
  count,
  ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count }],
  pilots: Array.from({ length: count }, (_, i) => pilot(i + 1)),
});
const report: Report = {
  systemId: 30000142,
  source: "zkillboard",
  enemies: sighting(6),
  losses: sighting(1),
};

function show(value: Report | undefined, detailed = false, complete = true) {
  const { container } = render(
    <ReportDetails report={value} complete={complete} minutes={10} now={NOW} detailed={detailed} />,
    {
      wrapper: I18nProvider,
    },
  );
  return {
    text: container.textContent,
    rows: container.querySelectorAll("li").length,
  };
}

describe("ReportDetails", () => {
  it("shows 8 lines over both sides and says how many more there are", () => {
    const { text, rows } = show({ ...report, enemies: sighting(10) });

    expect(rows).toBe(8); // 7 enemies and the one loss
    expect(text).toContain("Enemies 10 · 2m");
    expect(text).toContain("+3 more");
    expect(text).toContain("Enemy losses 1 · 2m");
    expect(text).toContain("Source: zKillboard");
  });

  it("lists every pilot when detailed, also of a fleet", () => {
    expect(show(report, true).rows).toBe(7);
    expect(show({ ...report, enemies: sighting(20), losses: null }, true).rows).toBe(20);
  });

  it("sums a fleet up by ship on the card", () => {
    const { text, rows } = show({ ...report, enemies: sighting(20), losses: null });

    expect(rows).toBe(1);
    expect(text).toContain("Rifter ×20");
    expect(text).not.toContain("Pilot 1");
  });

  it("does not claim there is no report while the reports are not all in", () => {
    const { text } = show(undefined, false, false);

    expect(text).toContain("still coming in");
    expect(text).not.toContain("No reports");
  });

  it("does not call a system without a report safe", () => {
    expect(show(undefined).text).toBe(
      "No reports in the last 10 minutes.This does not mean the system is safe.",
    );
  });
});
