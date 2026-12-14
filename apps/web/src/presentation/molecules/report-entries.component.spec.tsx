import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { IntelSighting, KillRecord, ReportPilot } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportEntries } from "./report-entries.component";

const pilot: ReportPilot = {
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
const kill = (killmailId: number): KillRecord => ({
  killmailId,
  systemId: 30000142,
  at: 0,
  pod: null,
  victim: { ...pilot, shipName: "Rifter", standing: "neutral" },
  attackers: { at: 0, count: 0, friendlyCount: 0, ships: [], pilots: [] },
});
const intel: IntelSighting = {
  at: 60_000,
  id: "a",
  notVisible: true,
  count: 4,
  ships: [{ shipTypeId: 22456, shipGroupId: 541, shipName: "Sabre", count: 1 }],
  pilots: [pilot],
};
const show = (said: IntelSighting | null, kills: KillRecord[] = [], limit = 2) =>
  render(<ReportEntries intel={said} kills={kills} now={3 * 60_000} limit={limit} />, {
    wrapper: I18nProvider,
  }).container.textContent;

describe("ReportEntries", () => {
  it("counts the kills it does not show", () => {
    const text = show(null, [kill(1), kill(2), kill(3)]);

    expect(text.match(/Rifter/g)).toHaveLength(2);
    expect(text.match(/by NPCs/g)).toHaveLength(1);
    expect(text).toContain("+1 more kill");
  });

  it("shows the kills past the limit on request, without the card's click", () => {
    const click = vi.fn();
    const view = render(
      <div onClick={click}>
        <ReportEntries intel={null} kills={[kill(1), kill(2)]} now={0} limit={1} expandable />
      </div>,
      { wrapper: I18nProvider },
    ).container;

    fireEvent.click(screen.getByRole("button", { name: "+1 more kill" }));

    expect(view.querySelectorAll("a")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer kills" }));
    expect(view.querySelectorAll("a")).toHaveLength(1);
    expect(click).not.toHaveBeenCalled();
  });

  it("puts the newer of intel and the kills first", () => {
    expect(show(intel, [kill(1)]).indexOf("Some PilotIntel")).toBeLessThan(
      show(intel, [kill(1)]).indexOf("by NPCs"),
    );
    const older = show({ ...intel, at: -1 }, [kill(1)]);
    expect(older.indexOf("Intel")).toBeGreaterThan(older.indexOf("by NPCs"));
  });

  it("shows intel as a sighting, in the same rows, with its nv and the people not written", () => {
    expect(show(intel)).toBe(
      "?Unknown shipSome PilotIntel2m?SabreUnknown pilot+3 moreNo visual (nv): there, but not seen.",
    );
    expect(
      screen.getByRole("list", { name: "Intel sighting of 4 pilots, not a kill" }),
    ).toBeTruthy();
  });

  it("keeps a row of placeholders when nothing but the system is known", () => {
    const text = show({ ...intel, notVisible: false, count: 0, ships: [], pilots: [] });

    expect(text).toBe("??Unknown shipUnknown pilotIntel2mNumber unknown.");
  });
});
