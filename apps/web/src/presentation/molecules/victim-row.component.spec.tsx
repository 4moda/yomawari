import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { KillRecord } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { VictimRow } from "./victim-row.component";

const kill: KillRecord = {
  killmailId: 7,
  systemId: 30000142,
  at: 0,
  pod: null,
  victim: {
    characterId: 1,
    name: "Victim",
    corporationId: 98000001,
    corporationName: "Some Corporation",
    allianceId: null,
    allianceName: null,
    ticker: "SOME",
    shipTypeId: 587,
    shipGroupId: 25,
    shipName: "Rifter",
    link: "https://zkillboard.com/kill/7/",
    seenAt: 0,
    standing: "bad",
  },
  attackers: { at: 0, count: 0, friendlyCount: 0, ships: [], pilots: [] },
};
const show = (value: KillRecord) =>
  render(
    <ul>
      <VictimRow kill={value} now={2 * 60_000} />
    </ul>,
    { wrapper: I18nProvider },
  ).container.textContent;

describe("VictimRow", () => {
  it("says the ship, then the pilot, and links the kill", () => {
    expect(show(kill)).toBe("RifterKillVictimSOME2m");
    expect(screen.getByRole("link", { name: /Victim.*zKillboard/ }).getAttribute("href")).toBe(
      "https://zkillboard.com/kill/7/",
    );
  });

  it("marks a pod lost after the ship", () => {
    const pod = { killmailId: 8, occurredAt: "2026-12-12T12:00:00.000Z", totalValue: 10_000 };

    expect(show({ ...kill, pod })).toContain("Rifter+ pod 10KKill");
    expect(screen.getByRole("link", { name: /^Pod lost too/ })).toBeTruthy();
  });

  it("keeps the click of its links from what holds the row", () => {
    const click = vi.fn();
    const pod = { killmailId: 8, occurredAt: "2026-12-12T12:00:00.000Z", totalValue: 10_000 };
    render(
      <ul onClick={click}>
        <VictimRow kill={{ ...kill, pod }} now={0} />
      </ul>,
      { wrapper: I18nProvider },
    );

    for (const link of screen.getAllByRole("link")) fireEvent.click(link);

    expect(click).not.toHaveBeenCalled();
  });

  it("has no pilot to name for a structure", () => {
    expect(show({ ...kill, victim: { ...kill.victim, characterId: null, name: null } })).toContain(
      "No pilot",
    );
  });
});
