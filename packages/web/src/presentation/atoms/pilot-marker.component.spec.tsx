import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PilotMarker } from "./pilot-marker.component";

function show() {
  return render(
    <svg>
      <PilotMarker characterId={91000001} name="some Pilot" x={300} y={400.5} />
    </svg>,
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

describe("PilotMarker raised", () => {
  it("lifts the portrait above a report's icons", () => {
    const { container } = render(
      <svg>
        <PilotMarker characterId={1} name="Some Pilot" x={0} y={0} raised />
      </svg>,
    );

    expect(container.querySelector("image")?.getAttribute("y")).toBe("-44");
    expect(container.querySelector("line")?.getAttribute("y1")).toBe("-20");
  });
});
