import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ShipClassShape } from "./ship-class-icon.component";

describe("ShipClassShape", () => {
  it("draws its own shape for each class", () => {
    const { container } = render(
      <svg>
        {(["small", "medium", "large", "other"] as const).map((shipClass) => (
          <ShipClassShape key={shipClass} shipClass={shipClass} />
        ))}
      </svg>,
    );
    const shapes = [...container.querySelectorAll("path")].map((p) => p.getAttribute("d"));

    expect(new Set(shapes).size).toBe(4);
  });
});
