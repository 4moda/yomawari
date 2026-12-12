import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReportPilot } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { PilotRow } from "./pilot-row.component";

const pilot: ReportPilot = {
  characterId: 91,
  name: "Some Pilot",
  corporationId: 98,
  corporationName: "Some Corp",
  allianceId: 99,
  allianceName: "Some Alliance",
  shipTypeId: 22456,
  shipGroupId: 541,
  shipName: "Sabre",
  link: "https://zkillboard.com/kill/1/",
  seenAt: 0,
};

function show(props: Partial<ReportPilot> = {}, detailed = false) {
  const { container } = render(
    <ul>
      <PilotRow pilot={{ ...pilot, ...props }} detailed={detailed} />
    </ul>,
    { wrapper: I18nProvider },
  );
  return {
    text: () => container.textContent,
    images: () => [...container.querySelectorAll("img")].map((img) => img.getAttribute("src")),
  };
}

describe("PilotRow", () => {
  it("shows the portrait, the alliance logo with both names as its tooltip, and the ship", () => {
    const { text, images } = show();

    expect(images()).toEqual([
      "https://images.evetech.net/characters/91/portrait?size=32",
      "https://images.evetech.net/alliances/99/logo?size=32",
    ]);
    expect(screen.getByRole("img", { name: "Some Corp · Some Alliance" }).title).toBe(
      "Some Corp · Some Alliance",
    );
    expect(text()).toBe("Some PilotSabre");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows the corporation logo without an alliance", () => {
    const { images } = show({ allianceId: null, allianceName: null });

    expect(images()[1]).toBe("https://images.evetech.net/corporations/98/logo?size=32");
  });

  it("adds the names as text and the kill link when detailed", () => {
    const { text } = show({}, true);

    expect(text()).toContain("Some Corp · Some Alliance");
    expect(screen.getByRole("link", { name: /Some Pilot.*zKillboard/ }).getAttribute("href")).toBe(
      "https://zkillboard.com/kill/1/",
    );
  });

  it("says what is not known", () => {
    expect(show({ name: null, shipName: null, shipGroupId: null }).text()).toBe(
      "Unknown pilotUnknown ship",
    );
  });
});
