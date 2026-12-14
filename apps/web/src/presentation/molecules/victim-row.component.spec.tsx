import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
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
      <VictimRow kill={value} />
    </ul>,
    { wrapper: I18nProvider },
  ).container.textContent;

beforeEach(() => {
  vi.setSystemTime(2 * 60_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("VictimRow", () => {
  it("says the ship, then the pilot, and links the kill", () => {
    expect(show(kill)).toBe("RifterVictim [SOME]Kill2:00");
    expect(
      screen.getByRole("link", { name: /^Killmail of Victim's kill/ }).getAttribute("href"),
    ).toBe("https://zkillboard.com/kill/7/");
  });

  it("links the picture and the label to the kill, and each name to its own page", () => {
    const victim = { ...kill.victim, characterId: 5, shipTypeId: 587, allianceId: 99 };
    const { container } = render(
      <ul>
        <VictimRow kill={{ ...kill, victim: { ...victim, ticker: "TICK" } }} />
      </ul>,
      { wrapper: I18nProvider },
    );

    const links = [...container.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://zkillboard.com/kill/7/",
      "https://zkillboard.com/ship/587/",
      "https://zkillboard.com/character/5/",
      "https://zkillboard.com/alliance/99/",
      "https://zkillboard.com/kill/7/",
    ]);
    // The picture is for the pointer only: the label beside it is the same link.
    expect(links.map((link) => link.tabIndex)).toEqual([-1, 0, 0, 0, 0]);
  });

  it("marks a pod lost after the ship", () => {
    const pod = { killmailId: 8, occurredAt: "2026-12-12T12:00:00.000Z", totalValue: 10_000 };

    expect(show({ ...kill, pod })).toContain("Rifter+ pod 10KVictim");
    expect(screen.getByRole("link", { name: /^Pod lost too/ })).toBeTruthy();
  });

  it("keeps the click of its links from what holds the row", () => {
    const click = vi.fn();
    const pod = { killmailId: 8, occurredAt: "2026-12-12T12:00:00.000Z", totalValue: 10_000 };
    render(
      <ul onClick={click}>
        <VictimRow kill={{ ...kill, pod }} />
      </ul>,
      { wrapper: I18nProvider },
    );

    for (const link of screen.getAllByRole("link")) fireEvent.click(link);

    expect(click).not.toHaveBeenCalled();
  });

  it("shows a structure's ticker in the name's place, else says it has no pilot", () => {
    const structure = { ...kill.victim, characterId: null, name: null };

    expect(show({ ...kill, victim: structure })).toBe("?Rifter[SOME]Kill2:00");
    expect(
      show({
        ...kill,
        victim: { ...structure, ticker: null, corporationName: null, allianceName: null },
      }),
    ).toContain("No pilot");
  });
});
