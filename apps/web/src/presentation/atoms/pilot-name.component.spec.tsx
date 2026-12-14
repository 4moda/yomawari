import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { PilotName } from "./pilot-name.component";

const who = {
  ticker: "TICK",
  corporationId: 98,
  corporationName: "Some Corp",
  allianceId: 99,
  allianceName: "Some Alliance",
};
const show = (element: React.ReactElement) => render(element, { wrapper: I18nProvider }).container;
const hrefs = () => screen.getAllByRole("link").map((link) => link.getAttribute("href"));

describe("PilotName", () => {
  it('says "Name [TICKER]", linking each, and tells the full names on the ticker', () => {
    const container = show(<PilotName name="Some Pilot" characterId={1} who={who} />);

    expect(container.textContent).toBe("Some Pilot [TICK]");
    expect(hrefs()).toEqual([
      "https://zkillboard.com/character/1/",
      "https://zkillboard.com/alliance/99/",
    ]);
    const ticker = screen.getByRole("link", { name: /Some Alliance · Some Corp/ });
    expect(ticker.title).toBe("Some Alliance · Some Corp");
  });

  it("puts the ticker where the name would be when there is none", () => {
    expect(show(<PilotName name={null} who={who} fallback="Unknown pilot" />).textContent).toBe(
      "[TICK]",
    );
    expect(show(<PilotName name={null} who={null} fallback="Unknown pilot" />).textContent).toBe(
      "Unknown pilot",
    );
  });

  it("keeps the link to a pilot whose name is not known", () => {
    const container = show(
      <PilotName name={null} characterId={1} who={who} fallback="Unknown pilot" />,
    );

    expect(container.textContent).toBe("Unknown pilot [TICK]");
    expect(hrefs()[0]).toBe("https://zkillboard.com/character/1/");
  });

  it("links a corporation's ticker to it, and names it while no ticker is known", () => {
    show(<PilotName name={null} who={{ ...who, allianceId: null, allianceName: null }} />);
    const container = show(
      <PilotName name={null} who={{ ...who, ticker: null, allianceName: null }} />,
    );

    expect(container.textContent).toBe("[Some Corp]");
    expect(hrefs()).toEqual([
      "https://zkillboard.com/corporation/98/",
      "https://zkillboard.com/corporation/98/",
    ]);
  });

  it("has no links where it must not, and still tells the full names", () => {
    show(<PilotName name="Some Pilot" characterId={1} who={who} linked={false} />);

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("img", { name: "Some Alliance · Some Corp" }).textContent).toBe(
      "[TICK]",
    );
  });
});
