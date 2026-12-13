import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Report } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportFeedRow } from "./report-feed-row.component";

const report: Report = {
  systemId: 30000142,
  source: "zkillboard",
  enemies: { at: 0, count: 1, ships: [], pilots: [] },
  losses: null,
};
const system = { name: "Jita", securityStatus: 0.94, securityBand: "high" } as const;

function show(jumps: number | null, fresh = false) {
  const onOpen = vi.fn();
  render(
    <ul>
      <ReportFeedRow
        report={report}
        system={system}
        jumps={jumps}
        now={4 * 60_000}
        fresh={fresh}
        onOpen={onOpen}
      />
    </ul>,
    { wrapper: I18nProvider },
  );
  return { onOpen, row: screen.getAllByRole("listitem")[0] };
}

describe("ReportFeedRow", () => {
  it("shows the system, its security, the jumps and the age, and opens it", () => {
    const { onOpen, row } = show(2);

    expect(row?.textContent).toContain("Jita0.92 jumps · 4m");
    expect(row?.hasAttribute("data-fresh")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Show Jita on the map" }));
    expect(onOpen).toHaveBeenCalledWith(30000142);
  });

  it("shows no jumps while they are unknown, and marks a new report", () => {
    const { row } = show(null, true);

    expect(row?.textContent).not.toContain("jump");
    expect(row?.textContent).toContain("4m");
    expect(row?.hasAttribute("data-fresh")).toBe(true);
  });
});
