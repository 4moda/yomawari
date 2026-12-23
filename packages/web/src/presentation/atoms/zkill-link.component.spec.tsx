import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { ZkillLink } from "./zkill-link.component";

const show = (element: React.ReactElement) => render(element, { wrapper: I18nProvider }).container;

describe("ZkillLink", () => {
  it("opens the page in a new tab without the click reaching what holds it", () => {
    const click = vi.fn();
    show(
      <div onClick={click}>
        <ZkillLink kind="ship" id={587} name="Rifter">
          Rifter
        </ZkillLink>
      </div>,
    );

    const link = screen.getByRole("link", { name: "Killmails of Rifter (opens in a new tab)" });
    fireEvent.click(link);

    expect(link.getAttribute("href")).toBe("https://zkillboard.com/ship/587/");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(click).not.toHaveBeenCalled();
  });

  it("is only text while the id is not known", () => {
    const container = show(
      <ZkillLink kind="character" id={null} name="Someone">
        Someone
      </ZkillLink>,
    );

    expect(container.textContent).toBe("Someone");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("can look like a link at once", () => {
    show(
      <ZkillLink kind="ship" id={587} name="Rifter" prominent>
        Rifter
      </ZkillLink>,
    );

    expect(screen.getByRole("link").className).toContain("prominent");
  });
});
