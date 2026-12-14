import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
    const row = show(<ParticipantRow pilot={pilot} ship={pilot} />);

    expect(row.textContent).toBe("RifterSome PilotSOME");
    expect([...row.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([
      "https://images.evetech.net/characters/1/portrait?size=32",
      "https://images.evetech.net/types/587/render?size=32",
    ]);
    expect(screen.getByTitle("Some Pilot · Some Corporation · Some Alliance")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("names the alliance while its ticker is not known", () => {
    const row = show(<ParticipantRow pilot={{ ...pilot, ticker: null }} ship={pilot} />);

    expect(row.textContent).toContain("Some Alliance");
  });

  it("keeps the place of what is not known, and counts ships without a pilot", () => {
    const ship = { shipTypeId: null, shipGroupId: null, shipName: null };

    expect(show(<ParticipantRow pilot={null} ship={ship} count={3} />).textContent).toBe(
      "??Unknown ship ×3Unknown pilot",
    );
  });

  it("links the name to the kill, also of a victim with no pilot", () => {
    show(<ParticipantRow pilot={{ ...pilot, characterId: null, name: null }} ship={pilot} link />);

    expect(screen.getByRole("link", { name: /No pilot.*zKillboard/ }).getAttribute("href")).toBe(
      "https://zkillboard.com/kill/7/",
    );
  });

  it("keeps the click of its link from what holds the row", () => {
    const click = vi.fn();
    render(
      <ul onClick={click}>
        <ParticipantRow pilot={pilot} ship={pilot} link />
      </ul>,
      { wrapper: I18nProvider },
    );

    fireEvent.click(screen.getByRole("link"));

    expect(click).not.toHaveBeenCalled();
  });
});
