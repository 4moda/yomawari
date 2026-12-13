import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Report } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportSides } from "./report-sides.component";

const report: Report = {
  systemId: 30000142,
  source: "zkillboard",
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
