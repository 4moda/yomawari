import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ShipClassIcon, ShipClassShape } from "./ship-class-icon.component";

describe("ShipClassShape", () => {
  it("masks each class with its own image", () => {
    const { container } = render(
      <svg>
        {(["frigate", "cruiser", "miningbarge"] as const).map((shipClass) => (
          <ShipClassShape key={shipClass} shipClass={shipClass} />
        ))}
      </svg>,
    );
    const images = [...container.querySelectorAll("image")].map((i) => i.getAttribute("href"));
    const masks = [...container.querySelectorAll("mask")].map((m) => `url(#${m.id})`);

    expect(new Set(images).size).toBe(3);
    expect([...container.querySelectorAll("path")].map((p) => p.getAttribute("mask"))).toEqual(
      masks,
    );
  });

  it("draws a plain shape for an unknown ship", () => {
    const { container } = render(
      <svg>
        <ShipClassShape shipClass="unknown" />
      </svg>,
    );

    expect(container.querySelector("image")).toBeNull();
    expect(container.querySelector("path[data-ship-class=unknown]")).not.toBeNull();
  });
});

describe("ShipClassIcon", () => {
  it("is a small svg with the class's icon, hidden from screen readers", () => {
    const { container } = render(<ShipClassIcon shipClass="battleship" />);

    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("[data-ship-class]")?.getAttribute("data-ship-class")).toBe(
      "battleship",
    );
  });
});
