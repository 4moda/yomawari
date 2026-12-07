import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { NeighborhoodResponse } from "@yomawari/shared/map";
import { I18nProvider } from "../providers/i18n.provider";
import { StarMap } from "./star-map.component";

/** Jita (centre) - Perimeter by gate, Jita - Maurasi by Ansiblex, and a J-space system. */
const neighborhood: NeighborhoodResponse = {
  start: 1,
  box: { width: 1000, height: 800 },
  systems: [
    {
      id: 1,
      name: "Jita",
      securityStatus: 0.9,
      securityBand: "high",
      distance: 0,
      point: { x: 50, y: 400 },
    },
    {
      id: 2,
      name: "Perimeter",
      securityStatus: 0.3,
      securityBand: "low",
      distance: 1,
      point: { x: 950, y: 400 },
    },
    {
      id: 3,
      name: "Maurasi",
      securityStatus: -0.2,
      securityBand: "null",
      distance: 1,
      point: { x: 500, y: 50 },
    },
    {
      id: 31000005,
      name: "Thera",
      securityStatus: -1,
      securityBand: "wormhole",
      distance: 1,
      point: null,
    },
  ],
  connections: [
    { from: 1, to: 2, kind: "stargate" },
    { from: 1, to: 3, kind: "jumpBridge" },
    { from: 1, to: 31000005, kind: "stargate" },
  ],
  sdeBuildNumber: 1,
};

function show(onPick = vi.fn()) {
  const { container } = render(<StarMap neighborhood={neighborhood} onPick={onPick} />, {
    wrapper: I18nProvider,
  });
  const svg = container.querySelector("svg");
  if (svg === null) throw new Error("no svg");
  return { svg, onPick };
}

describe("StarMap", () => {
  it("is a labelled group with the response box as the viewBox", () => {
    const { svg } = show();

    expect(svg.getAttribute("viewBox")).toBe("0 0 1000 800");
    expect(screen.getByRole("group", { name: "Star map" })).toBe(svg);
  });

  it("draws each connection between placed systems, Ansiblex apart from gates", () => {
    const lines = [...show().svg.querySelectorAll("line")];

    expect(lines.map((l) => [l.getAttribute("x2"), l.getAttribute("y2")])).toEqual([
      ["950", "400"],
      ["500", "50"],
    ]);
    expect(lines[0]?.getAttribute("class")).toMatch(/stargate/);
    expect(lines[1]?.getAttribute("class")).toMatch(/jump-bridge/);
  });

  it("draws placed systems by band with their names, the centre highlighted", () => {
    show();

    const jita = screen.getByRole("img", { name: "Jita" });
    expect(jita.getAttribute("class")).toMatch(/centre/);
    const [ring, dot] = [...jita.querySelectorAll("circle")];
    expect(ring?.getAttribute("class")).toMatch(/ring/);
    expect(dot?.getAttribute("class")).toMatch(/high/);
    expect(Number(ring?.getAttribute("r"))).toBeGreaterThan(Number(dot?.getAttribute("r")));
    expect(screen.getByRole("button", { name: "Maurasi" }).textContent).toBe("Maurasi");
    expect(screen.queryByRole("button", { name: "Thera" })).toBeNull();
  });

  it("draws the centre last, on top of the others", () => {
    const groups = [...show().svg.querySelectorAll("g")];

    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual([
      "Perimeter",
      "Maurasi",
      "Jita",
    ]);
  });

  it("reports a clicked or keyed system to centre on it", () => {
    const { onPick } = show();

    fireEvent.click(screen.getByRole("button", { name: "Perimeter" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Maurasi" }), { key: "Enter" });

    expect(onPick.mock.calls).toEqual([[2], [3]]);
  });

  it("picks on Space without scrolling, and ignores a held key", () => {
    const { onPick } = show();
    const perimeter = screen.getByRole("button", { name: "Perimeter" });

    const notPrevented = fireEvent.keyDown(perimeter, { key: " " });
    fireEvent.keyDown(perimeter, { key: " ", repeat: true });

    expect(notPrevented).toBe(false); // preventDefault was called
    expect(onPick.mock.calls).toEqual([[2]]);
  });

  // Wheel, drag and pinch belong to d3-zoom and are checked in the E2E test; the buttons use the
  // same zoom. The box is 1000 x 800, so a button zooms around (500, 400).
  it("zooms the positions with the buttons, between 1x and 8x, and resets", () => {
    show();
    const maurasi = () => {
      const dot = screen.getByRole("button", { name: "Maurasi" }).querySelector("circle");
      return [dot?.getAttribute("cx"), dot?.getAttribute("cy"), dot?.getAttribute("r")];
    };
    const press = (name: string, times = 1) => {
      for (let i = 0; i < times; i++) fireEvent.click(screen.getByRole("button", { name }));
    };

    press("Zoom out");
    expect(maurasi()).toEqual(["500", "50", "8"]); // already the whole map
    press("Zoom in");
    expect(maurasi()).toEqual(["500", "-125", "8"]); // 400 + 1.5 * (50 - 400); the size stays
    press("Zoom in", 6);
    expect(maurasi()).toEqual(["500", "-2400", "8"]); // 400 + 8 * (50 - 400)
    press("Reset zoom");
    expect(maurasi()).toEqual(["500", "50", "8"]);
  });

  it("starts unzoomed when the centre changes", () => {
    const { rerender } = render(<StarMap neighborhood={neighborhood} onPick={vi.fn()} />, {
      wrapper: I18nProvider,
    });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));

    rerender(<StarMap neighborhood={{ ...neighborhood, start: 2 }} onPick={vi.fn()} />);

    const jita = screen.getByRole("button", { name: "Jita" }).querySelector("circle");
    expect([jita?.getAttribute("cx"), jita?.getAttribute("cy")]).toEqual(["50", "400"]);
  });

  it("does nothing for the centre, which is not a button", () => {
    const { onPick } = show();
    const jita = screen.getByRole("img", { name: "Jita" });

    fireEvent.click(jita);
    fireEvent.keyDown(jita, { key: "Enter" });

    expect(screen.queryByRole("button", { name: "Jita" })).toBeNull();
    expect(jita.hasAttribute("tabindex")).toBe(false);
    expect(onPick).not.toHaveBeenCalled();
  });
});
