import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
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

/** A system without a point yet, for the tests that place their own. */
function system(id: number, name: string, distance: number) {
  return {
    id,
    name,
    securityStatus: 0.5,
    securityBand: "high" as const,
    distance,
    point: null,
  };
}

function show(onPick = vi.fn()) {
  const { container } = render(<StarMap neighborhood={neighborhood} onPick={onPick} />, {
    wrapper: I18nProvider,
  });
  const svg = container.querySelector("svg");
  if (svg === null) throw new Error("no svg");
  const layer = svg.querySelector(":scope > g");
  if (layer === null) throw new Error("no layer");
  return { svg, layer, onPick };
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
    const maurasi = screen.getByRole("button", { name: "Maurasi" });
    expect(maurasi.textContent).toBe("Maurasi");
    expect(maurasi.getAttribute("transform")).toBe("translate(500 50)");
    expect(screen.queryByRole("button", { name: "Thera" })).toBeNull();
  });

  it("draws the centre last, on top of the others", () => {
    const groups = [...show().svg.querySelectorAll("g[aria-label]")];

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
  it("zooms the map layer with the buttons, between 1x and 8x, and resets", () => {
    const { svg, layer } = show();
    const zoomed = () => [
      layer.getAttribute("transform"),
      svg.style.getPropertyValue("--map-zoom"),
    ];
    const press = (name: string, times = 1) => {
      for (let i = 0; i < times; i++) fireEvent.click(screen.getByRole("button", { name }));
    };

    press("Zoom out");
    expect(zoomed()).toEqual(["translate(0,0) scale(1)", "1"]); // already the whole map
    press("Zoom in");
    expect(zoomed()).toEqual(["translate(-250,-200) scale(1.5)", "1.5"]);
    press("Zoom in", 6);
    expect(zoomed()).toEqual(["translate(-3500,-2800) scale(8)", "8"]);
    press("Reset zoom");
    expect(zoomed()).toEqual(["translate(0,0) scale(1)", "1"]);
  });

  it("does not render in React during a zoom, and renders once when it ends", () => {
    // d3-zoom ends a wheel gesture 150 ms after the last wheel event.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const onRender = vi.fn();
      const { container } = render(
        <Profiler id="map" onRender={onRender}>
          <StarMap neighborhood={neighborhood} onPick={vi.fn()} />
        </Profiler>,
        { wrapper: I18nProvider },
      );
      const svg = container.querySelector("svg");
      if (svg === null) throw new Error("no svg");
      const commits = onRender.mock.calls.length;

      fireEvent.wheel(svg, { deltaY: -100 });
      fireEvent.wheel(svg, { deltaY: -100 });
      expect(svg.style.getPropertyValue("--map-zoom")).not.toBe("1");
      expect(onRender).toHaveBeenCalledTimes(commits);

      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(onRender).toHaveBeenCalledTimes(commits + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  // At 1x the two labels overlap (about 453-547 and 531-589 across); the button zooms 1.5x around
  // x = 500, which moves Ikuchi to 590 and its label clear of Niyabainen's.
  it("hides a name that overlaps one nearer the centre, shows it zoomed in, and resets", () => {
    const crowded: NeighborhoodResponse = {
      ...neighborhood,
      systems: [
        ...neighborhood.systems,
        { ...system(4, "Niyabainen", 1), point: { x: 500, y: 400 } },
        { ...system(5, "Ikuchi", 2), point: { x: 560, y: 400 } },
      ],
    };
    const { rerender } = render(<StarMap neighborhood={crowded} onPick={vi.fn()} />, {
      wrapper: I18nProvider,
    });
    const label = (name: string) =>
      screen.getByRole(name === "Jita" ? "img" : "button", { name }).querySelector("text");

    expect(label("Jita")?.getAttribute("class")).not.toMatch(/hidden/);
    expect(label("Niyabainen")?.getAttribute("class")).not.toMatch(/hidden/);
    // Hidden, but still named for assistive technology and shown on hover or focus (SCSS).
    expect(label("Ikuchi")?.getAttribute("class")).toMatch(/hidden/);
    expect(screen.getByRole("button", { name: "Ikuchi" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(label("Ikuchi")?.getAttribute("class")).not.toMatch(/hidden/);

    // A new centre starts unzoomed, and its labels are placed for 1x.
    rerender(<StarMap neighborhood={{ ...crowded, start: 3 }} onPick={vi.fn()} />);
    expect(label("Ikuchi")?.getAttribute("class")).toMatch(/hidden/);
  });

  it("does not zoom on a double click, which re-centres instead", async () => {
    const { layer } = show();

    fireEvent.doubleClick(screen.getByRole("button", { name: "Perimeter" }));
    // d3-zoom's double-click zoom is a 250 ms transition; wait past it.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));

    expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(1)");
  });

  it("starts unzoomed when the centre changes", () => {
    const { container, rerender } = render(
      <StarMap neighborhood={neighborhood} onPick={vi.fn()} />,
      { wrapper: I18nProvider },
    );
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));

    rerender(<StarMap neighborhood={{ ...neighborhood, start: 2 }} onPick={vi.fn()} />);

    const layer = container.querySelector("svg > g");
    expect(layer?.getAttribute("transform")).toBe("translate(0,0) scale(1)");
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
