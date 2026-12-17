import { act, render } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { TargetMarker, type TargetMarkerHandle } from "./target-marker.component";

const jita = { name: "Jita", x: 100, y: 200 };
const tama = { name: "Tama", x: 300, y: 400 };

describe("TargetMarker", () => {
  it("marks the pointed system, and the held one over it", () => {
    const ref = createRef<TargetMarkerHandle>();
    const draw = (held: typeof jita | null) => (
      <svg>
        <TargetMarker ref={ref} held={held} />
      </svg>
    );
    const { container, rerender } = render(draw(null));
    expect(container.querySelector("g")).toBeNull();

    act(() => {
      ref.current?.point(jita);
    });
    expect(container.textContent).toBe("Jita");
    expect(container.querySelector("g")?.getAttribute("transform")).toBe("translate(100 200)");

    rerender(draw(tama));
    expect(container.textContent).toBe("Tama");

    rerender(draw(null));
    act(() => {
      ref.current?.point(null);
    });
    expect(container.querySelector("g")).toBeNull();
  });
});
