import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { describe, expect, it, vi } from "vitest";
import type { UniverseFile, UniverseSystem } from "@yomawari/shared/universe";
import { I18nProvider } from "../providers/i18n.provider";
import { UniverseMap } from "./universe-map.component";

function system(
  id: number,
  securityBand: UniverseSystem["securityBand"],
  at: { x: number; y: number } | null,
) {
  return { id, securityBand, universeMap: at } as UniverseSystem;
}

/** Three k-space systems in a line by gate (high - low - null), and a J-space system. */
const universe = {
  universeMapBox: { width: 1000, height: 1000 },
  systems: [
    system(30000142, "high", { x: 100, y: 200 }),
    system(30002813, "low", { x: 300, y: 400.5 }),
    system(30001000, "null", { x: 500, y: 600 }),
    system(31000005, "wormhole", null),
  ],
  stargates: [
    { from: 30000142, to: 30002813 },
    { from: 30001000, to: 30002813 },
    { from: 30001000, to: 31000005 }, // left out: J-space is not on the map
  ],
} as unknown as UniverseFile;

function show() {
  const { container } = render(<UniverseMap universe={{ status: "ok", value: universe }} />, {
    wrapper: I18nProvider,
  });
  const svg = container.querySelector("svg");
  const layer = svg?.querySelector(":scope > g");
  if (!svg || !layer) throw new Error("no map");
  return { svg, layer };
}

describe("UniverseMap", () => {
  it("says the map is loading, or that it failed", () => {
    const { rerender } = render(<UniverseMap universe={{ status: "loading" }} />, {
      wrapper: I18nProvider,
    });
    expect(screen.getByRole("status").textContent).toBe("Loading the universe map…");

    rerender(<UniverseMap universe={{ status: "error" }} />);
    expect(screen.getByRole("alert").textContent).toBe(
      "Could not load the universe map. Reload the page to try again.",
    );
  });

  it("is a labelled picture with the universe box as the viewBox", () => {
    const { svg } = show();

    expect(svg.getAttribute("viewBox")).toBe("0 0 1000 1000");
    expect(screen.getByRole("img", { name: "Universe map" })).toBe(svg);
  });

  it("draws the gates in one path and the k-space systems in one path per band", () => {
    const paths = [...show().layer.querySelectorAll("path")];

    expect(paths.map((p) => [p.getAttribute("class"), p.getAttribute("d")])).toEqual([
      [expect.stringMatching(/gates/), "M100 200L300 400.5M500 600L300 400.5"],
      [expect.stringMatching(/dots.*high/), "M100 200h0"],
      [expect.stringMatching(/dots.*low/), "M300 400.5h0"],
      [expect.stringMatching(/dots.*null/), "M500 600h0"],
    ]);
  });

  // Wheel, drag and pinch belong to d3-zoom and are checked in the E2E test; the buttons use the
  // same zoom. The box is 1000 x 1000, so a button zooms around (500, 500).
  it("zooms the map layer with the buttons, between 1x and 16x, and resets", () => {
    const { svg, layer } = show();
    const press = (name: string, times = 1) => {
      for (let i = 0; i < times; i++) fireEvent.click(screen.getByRole("button", { name }));
    };

    press("Zoom out");
    expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(1)");
    press("Zoom in");
    expect(layer.getAttribute("transform")).toBe("translate(-250,-250) scale(1.5)");
    expect(svg.style.getPropertyValue("--map-zoom")).toBe("1.5"); // sizes the dots (SCSS)
    press("Zoom in", 7);
    expect(layer.getAttribute("transform")).toBe("translate(-7500,-7500) scale(16)");
    press("Reset zoom");
    expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(1)");
  });

  it("does not zoom on a double click, which will pick a system instead", async () => {
    const { svg, layer } = show();

    fireEvent.doubleClick(svg);
    // d3-zoom's double-click zoom is a 250 ms transition; wait past it.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));

    expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(1)");
  });

  it("does not render in React during a zoom or when it ends", () => {
    // d3-zoom ends a wheel gesture 150 ms after the last wheel event.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const onRender = vi.fn();
      const { container } = render(
        <Profiler id="universe" onRender={onRender}>
          <UniverseMap universe={{ status: "ok", value: universe }} />
        </Profiler>,
        { wrapper: I18nProvider },
      );
      const svg = container.querySelector("svg");
      if (svg === null) throw new Error("no svg");
      const commits = onRender.mock.calls.length;

      fireEvent.wheel(svg, { deltaY: -100 });
      fireEvent.wheel(svg, { deltaY: -100 });
      act(() => {
        vi.advanceTimersByTime(150);
      });

      expect(svg.querySelector("g")?.getAttribute("transform")).not.toBe("translate(0,0) scale(1)");
      expect(onRender).toHaveBeenCalledTimes(commits);
    } finally {
      vi.useRealTimers();
    }
  });
});
