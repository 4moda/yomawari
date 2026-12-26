import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import type { NearPilot } from "../../domain/nearest-pilot.service";
import type { FeedEntry } from "../../domain/report-feed.service";
import { I18nProvider } from "../providers/i18n.provider";
import type { KillRecord, ReportPilot } from "../../domain/report.value";
import { ReportFeedRow } from "./report-feed-row.component";

const system = { name: "Jita", securityStatus: 0.94, securityBand: "high" } as const;

function show(jumps: number | null, fresh = false, nearest?: NearPilot) {
  const onOpen = vi.fn();
  const entry: FeedEntry = {
    systemId: 30000142,
    kills: [],
    intel: null,
    enemies: null,
    at: 0,
    jumps,
  };
  render(
    <ul>
      <ReportFeedRow
        entry={entry}
        nearest={nearest}
        system={system}
        fresh={fresh}
        onOpen={onOpen}
      />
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

  it("shows whom the jumps are counted from, when there are several", () => {
    const nearest = { characterId: 2, name: "Scout", jumps: 2 };
    show(2, false, nearest);
    expect(screen.getByRole("img", { name: "Scout" })).toBeTruthy();
  });

  it("follows a change of the enemies alone, as when one was seen elsewhere since", () => {
    const pilot = (characterId: number, name: string): ReportPilot => ({
      characterId,
      name,
      corporationId: null,
      corporationName: null,
      allianceId: null,
      allianceName: null,
      shipTypeId: 587,
      shipGroupId: 25,
      shipName: "Rifter",
      link: null,
      seenAt: 0,
    });
    const seen = [pilot(1, "Gone"), pilot(2, "Still here")];
    const kill: KillRecord = {
      killmailId: 7,
      systemId: 30000142,
      at: 0,
      pod: null,
      victim: { ...pilot(3, "Victim"), standing: "neutral" },
      attackers: { at: 0, count: 2, friendlyCount: 0, ships: [], pilots: seen },
    };
    const onOpen = vi.fn();
    const kills = [kill];
    const row = (pilots: ReportPilot[]) => (
      <ReportFeedRow
        entry={{
          systemId: 30000142,
          kills,
          intel: null,
          enemies: { at: 0, count: pilots.length, ships: [], pilots },
          at: 0,
          jumps: null,
        }}
        system={system}
        fresh={false}
        onOpen={onOpen}
      />
    );
    const view = render(row(seen), { wrapper: I18nProvider });
    expect(view.container.textContent).toContain("Gone");

    view.rerender(row(seen.slice(1)));

    expect(view.container.textContent).not.toContain("Gone");
    expect(view.container.textContent).toContain("Still here");
  });

  it("shows no jumps while they are unknown, and marks a new report", () => {
    const { row } = show(null, true);

    expect(row?.textContent).not.toContain("jump");
    expect(row?.textContent).toContain("4:00");
    expect(row?.hasAttribute("data-fresh")).toBe(true);
  });
});
