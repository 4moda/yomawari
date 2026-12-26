import { render, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportCard } from "./report-card.component";

function show(props: Partial<ComponentProps<typeof ReportCard>> = {}) {
  render(
    <ReportCard
      id="card"
      system={{ name: "Jita", securityStatus: 0.945, securityBand: "high" }}
      constellationName="Kimotoro"
      regionName="The Forge"
      jumps={3}
      report={undefined}
      kills={[]}
      complete
      minutes={5}
      at={{ point: { x: 10, y: 20 }, frame: { width: 800, height: 600 } }}
      {...props}
    />,
    { wrapper: I18nProvider },
  );
  return screen.getByRole("tooltip");
}

describe("ReportCard", () => {
  it("says where the system is, how far, and what was reported there", () => {
    const card = show();

    expect(card.textContent).toContain("Jita 0.9");
    expect(card.textContent).toContain("Kimotoro · The Forge");
    expect(card.textContent).toContain("3 jumps from you");
    expect(card.textContent).toContain("No reports in the last 5 minutes.");
    // Unmeasured in this DOM, so beside the point; e2e checks the fit with a real size.
    expect(card.style.left).toBe("34px");
  });

  it("names the gate the enemy is at", () => {
    const intel = { at: 0, id: "a", notVisible: true, count: 0, ships: [], pilots: [] };
    const report = {
      systemId: 30000142,
      enemies: null,
      losses: null,
      intel: { ...intel, notes: ["gate"] as const, gateSystemId: 30000144 },
    };

    expect(show({ report, gateName: "Perimeter" }).textContent).toContain("Gate: Perimeter");
  });

  it("names whom the jumps are counted from, when there are several", () => {
    expect(show({ jumpsFrom: "Scout" }).textContent).toContain("3 jumps from Scout");
  });

  it("leaves out the distance when the character's place is not known", () => {
    expect(show({ jumps: null }).textContent).not.toContain("from you");
  });
});
