import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Report } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportSides } from "./report-sides.component";

const report: Report = {
  systemId: 30000142,
  enemies: null,
  losses: {
    at: 0,
    count: 2,
    ships: [{ shipTypeId: 587, shipGroupId: 25, shipName: "Rifter", count: 2 }],
    pilots: [],
  },
};

// The sharing of lines between the sides is tested through report-details.
describe("ReportSides", () => {
  it("shows only the sides there are, with the age and ships without a pilot", () => {
    const { container } = render(<ReportSides report={report} now={3 * 60_000} />, {
      wrapper: I18nProvider,
    });

    expect(container.textContent).toBe("Enemy losses 2 · 3mRifter ×2");
  });
});

describe("ReportSides with intel", () => {
  const pilot = {
    characterId: 1,
    name: "Some Pilot",
    corporationId: null,
    corporationName: null,
    allianceId: null,
    allianceName: null,
    shipTypeId: null,
    shipGroupId: null,
    shipName: null,
    link: null,
    seenAt: 0,
  };
  const intel = {
    at: 60_000,
    id: "a",
    notVisible: true,
    count: 4,
    ships: [{ shipTypeId: 22456, shipGroupId: 541, shipName: "Sabre", count: 1 }],
    pilots: [pilot],
  };
  const show = (value: typeof intel) =>
    render(<ReportSides report={{ ...report, intel: value }} now={3 * 60_000} />, {
      wrapper: I18nProvider,
    }).container.textContent;

  it("puts intel, newer than the losses, apart with its nv and the people not written", () => {
    expect(show(intel)).toBe(
      "Intel: enemies 4 · 2mNo visual (nv): there, but not seen.Some PilotSabre ×1+3 more" +
        "Enemy losses 2 · 3mRifter ×2",
    );
  });

  it("says when the number is not known", () => {
    const text = show({ ...intel, notVisible: false, count: 0, ships: [], pilots: [] });

    expect(text).toContain("Intel: enemies, number unknown · 2m");
    expect(text).not.toContain("nv");
  });
});
