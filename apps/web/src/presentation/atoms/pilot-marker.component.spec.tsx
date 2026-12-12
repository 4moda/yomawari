import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { PilotMarker } from "./pilot-marker.component";

function show() {
  return render(
    <svg>
      <PilotMarker characterId={91000001} name="some Pilot" x={300} y={400.5} />
    </svg>,
    { wrapper: I18nProvider },
  );
}

describe("PilotMarker", () => {
  it("draws the portrait and the name at the system, decorative for assistive technology", () => {
    const { getByTestId, getByText, container } = show();

    const marker = getByTestId("pilot-marker");
    expect(marker.getAttribute("transform")).toBe("translate(300 400.5)");
    expect(marker.getAttribute("aria-hidden")).toBe("true");
    expect(getByText("some Pilot")).toBeTruthy();
    const image = container.querySelector("image");
    expect(image?.getAttribute("href")).toBe(
      "https://images.evetech.net/characters/91000001/portrait?size=64",
    );
    expect(image?.querySelector("title")?.textContent).toBe("Portrait of some Pilot");
  });

  it("shows the name's first letter when the portrait cannot be loaded", () => {
    const { getByText, container } = show();

    const image = container.querySelector("image");
    if (image === null) throw new Error("no portrait");
    fireEvent.error(image);

    expect(container.querySelector("image")).toBeNull();
    expect(getByText("S")).toBeTruthy();
  });
});
