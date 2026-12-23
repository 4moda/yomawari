import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReportPilot } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ParticipantRow } from "./participant-row.component";

const pilot: ReportPilot = {
  characterId: 1,
  name: "Some Pilot",
  corporationId: 98000001,
  corporationName: "Some Corporation",
  allianceId: 99000001,
  allianceName: "Some Alliance",
  ticker: "SOME",
  shipTypeId: 587,
  shipGroupId: 25,
  shipName: "Rifter",
  link: "https://zkillboard.com/kill/7/",
  seenAt: 0,
};
const show = (row: React.ReactElement) =>
  render(<ul>{row}</ul>, { wrapper: I18nProvider }).container;

describe("ParticipantRow", () => {
  it("shows the pictures, the ship, the pilot and their ticker", () => {
    const row = show(<ParticipantRow tone="enemy" pilot={pilot} ship={pilot} />);

    expect(row.textContent).toBe("RifterSome Pilot [SOME]");
    expect([...row.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([
      "https://images.evetech.net/types/587/render?size=32",
      "https://images.evetech.net/characters/1/portrait?size=32",
    ]);
    expect(screen.getByTitle("Some Pilot · Some Corporation · Some Alliance")).toBeTruthy();
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "https://zkillboard.com/ship/587/",
      "https://zkillboard.com/character/1/",
      "https://zkillboard.com/alliance/99000001/",
    ]);
  });

  it("keeps the link to a pilot whose name is not known", () => {
    const row = show(<ParticipantRow tone="enemy" pilot={{ ...pilot, name: null }} ship={pilot} />);

    expect(row.textContent).toBe("RifterUnknown pilot [SOME]");
    expect(screen.getByRole("link", { name: /^Killmails of Unknown pilot/ })).toBeTruthy();
  });

  it("names the alliance while its ticker is not known", () => {
    const row = show(
      <ParticipantRow tone="enemy" pilot={{ ...pilot, ticker: null }} ship={pilot} />,
    );

    expect(row.textContent).toContain("Some Alliance");
  });

  it("keeps the place of what is not known, and counts ships without a pilot", () => {
    const ship = { shipTypeId: null, shipGroupId: null, shipName: null };

    expect(
      show(<ParticipantRow tone="enemy" pilot={null} ship={ship} count={3} />).textContent,
    ).toBe("??Unknown ship ×3Unknown pilot");
    // No id, no link.
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("puts a word about the row in the place of a pilot nobody named, and the rest at the end", () => {
    const row = show(
      <ParticipantRow tone="intel" pilot={null} ship={pilot} label="No visual" end="Intel" />,
    );

    expect(row.textContent).toBe("?RifterNo visualIntel");
  });
});
