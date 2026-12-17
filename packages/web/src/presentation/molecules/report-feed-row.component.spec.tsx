import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import type { FeedEntry } from "../../domain/report-feed.service";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportFeedRow } from "./report-feed-row.component";

const system = { name: "Jita", securityStatus: 0.94, securityBand: "high" } as const;

function show(jumps: number | null, fresh = false) {
  const onOpen = vi.fn();
  const entry: FeedEntry = { systemId: 30000142, kills: [], intel: null, at: 0, jumps };
  render(
    <ul>
      <ReportFeedRow entry={entry} system={system} fresh={fresh} onOpen={onOpen} />
    </ul>,
    { wrapper: I18nProvider },
  );
  return { onOpen, row: screen.getAllByRole("listitem")[0] };
}

beforeEach(() => {
  vi.setSystemTime(4 * 60_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ReportFeedRow", () => {
  it("shows the system, its security, the jumps and the age, and opens it", () => {
    const { onOpen, row } = show(2);

    expect(row?.textContent).toContain("Jita0.92 jumps · 4:00");
    expect(row?.hasAttribute("data-fresh")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Show Jita on the map" }));
    expect(onOpen).toHaveBeenCalledWith(30000142);
  });

  it("shows no jumps while they are unknown, and marks a new report", () => {
    const { row } = show(null, true);

    expect(row?.textContent).not.toContain("jump");
    expect(row?.textContent).toContain("4:00");
    expect(row?.hasAttribute("data-fresh")).toBe(true);
  });
});
