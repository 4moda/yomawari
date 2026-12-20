import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemActivityDto } from "@yomawari/shared/activity";
import type { DiplomacyRelation } from "@yomawari/shared/diplomacy";
import type { GangDto } from "@yomawari/shared/threat";
import type { UniverseFile, UniverseSystem } from "@yomawari/shared/universe";
import { select } from "d3-selection";
import { I18nProvider } from "../providers/i18n.provider";
import { UniverseMap } from "./universe-map.component";

// d3-timer, which runs the glides, keeps the window.requestAnimationFrame it finds when it loads.
// Making frames with setTimeout before that lets a test's fake timers drive them.
vi.hoisted(() => {
  window.requestAnimationFrame = (frame) =>
    window.setTimeout(() => {
      frame(performance.now());
    }, 16);
});

function system(
  id: number,
  name: string,
  regionId: number,
  securityBand: UniverseSystem["securityBand"],
  at: { x: number; y: number } | null,
) {
  return { id, name, regionId, securityBand, universeMap: at } as UniverseSystem;
}

/**
 * Three k-space systems in a line by gate (high - low - null) in two regions, and a J-space
 * system in a region with nothing on the map.
 */
const universe = {
  universeMapBox: { width: 1000, height: 1000 },
  regions: [
    { id: 10000002, name: "The Forge" },
    { id: 10000047, name: "Providence" },
    { id: 11000001, name: "A-R00001" },
  ],
  systems: [
    system(30000142, "Jita", 10000002, "high", { x: 100, y: 200 }),
    system(30002813, "Tama", 10000002, "low", { x: 300, y: 400.5 }),
    system(30001000, "Amamake", 10000047, "null", { x: 500, y: 520 }),
    system(31000005, "Thera", 11000001, "wormhole", null),
  ],
  constellations: [],
  stargates: [
    { from: 30000142, to: 30002813 },
    { from: 30001000, to: 30002813 },
    { from: 30001000, to: 31000005 }, // left out: J-space is not on the map
  ],
} as unknown as UniverseFile;

const noPick = { selected: null, centreOn: null, onPick: () => {} };

// The map remembers where it was left.
afterEach(() => {
  localStorage.clear();
});

function show(props: Partial<Omit<ComponentProps<typeof UniverseMap>, "universe">> = {}) {
  const { container, rerender } = render(
    <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} {...props} />,
    { wrapper: I18nProvider },
  );
  const svg = container.querySelector<SVGSVGElement>("svg[aria-label]");
  const layer = svg?.querySelector(":scope > g");
  if (!svg || !layer) throw new Error("no map");
  zoomOutToWhole(layer);
  return { svg, layer, rerender };
}

/**
 * The map starts two zoom steps in, unless it goes to a system at once. Most tests count in box
 * pixels at 1x, so this takes those steps back.
 */
function zoomOutToWhole(layer: Element) {
  if (layer.getAttribute("transform")?.endsWith(" scale(2.25)")) press("Zoom out", 2);
}

/** The names on the map, as drawn. */
function names(svg: SVGSVGElement) {
  return [...svg.querySelectorAll("text")].map((text) => text.textContent);
}

function press(name: string, times = 1) {
  for (let i = 0; i < times; i++) fireEvent.click(screen.getByRole("button", { name }));
}

/**
 * A mouse event with `window` as its view, where d3-zoom listens during a drag. jsdom's
 * constructor does not take this `window` as the view, so it is set on the event.
 */
function mouse(target: EventTarget, type: string, clientX: number, clientY = 500) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, "view", { value: window });
  act(() => {
    target.dispatchEvent(event);
  });
}

function transformOf(layer: Element) {
  const match = /translate\(([-\d.]+),([-\d.]+)\) scale\(([\d.]+)\)/.exec(
    layer.getAttribute("transform") ?? "",
  );
  if (!match) throw new Error(`unexpected transform: ${layer.getAttribute("transform") ?? ""}`);
  return { x: Number(match[1]), y: Number(match[2]), k: Number(match[3]) };
}

describe("UniverseMap", () => {
  it("says the map is loading, or that it failed", () => {
    const { rerender } = render(<UniverseMap universe={{ status: "loading" }} {...noPick} />, {
      wrapper: I18nProvider,
    });
    expect(screen.getByRole("status").textContent).toBe("Loading the universe map…");

    rerender(<UniverseMap universe={{ status: "error" }} {...noPick} />);
    expect(screen.getByRole("alert").textContent).toBe(
      "Could not load the universe map. Reload the page to try again.",
    );
  });

  it("is a labelled picture with the universe box as the viewBox", () => {
    const { svg } = show();

    expect(svg.getAttribute("viewBox")).toBe("0 0 1000 1000");
    expect(screen.getByRole("img", { name: "Universe map" })).toBe(svg);
    expect(
      screen.getByRole("img", {
        description:
          "Click near a system to select it, or find a system by name to centre the map on it. Right-click or long-press a system for its menu; the Menu key or Shift+F10 opens the selected system's.",
      }),
    ).toBe(svg);
  });

  // jsdom does not lay out: the svg is at (0, 0) and one box unit is one pixel.
  it("picks the system nearest to a click within 11 px at 1x, and nothing farther", () => {
    const onPick = vi.fn();
    const { svg } = show({ onPick });

    fireEvent.click(svg, { clientX: 107, clientY: 193 }); // about 10 px from Jita (100, 200)
    expect(onPick).toHaveBeenLastCalledWith(30000142);
    fireEvent.click(svg, { clientX: 300, clientY: 413 }); // 12.5 px from Tama (300, 400.5)
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("picks from farther away when the zoom makes the dots bigger", () => {
    const onPick = vi.fn();
    const { svg, rerender } = show({ onPick });
    // Amamake centred at 24x, at (500, 500): a click 14 px away is past the 12 px there.
    rerender(
      <UniverseMap
        universe={{ status: "ok", value: universe }}
        {...noPick}
        onPick={onPick}
        centreOn={{ id: 30001000 }}
      />,
    );
    fireEvent.click(svg, { clientX: 500, clientY: 514 });
    expect(onPick).not.toHaveBeenCalled();

    // Three presses reach 54x around the same point: 10 px dots, picked within 15 px.
    press("Zoom in", 3);
    expect(svg.style.getPropertyValue("--map-dot")).toBe("10");
    fireEvent.click(svg, { clientX: 500, clientY: 514 });
    expect(onPick).toHaveBeenLastCalledWith(30001000);
  });

  it("rings the selected system above the dots and below the names, if it is on the map", () => {
    const { svg, layer, rerender } = show({ selected: 30002813 });
    const ring = () => svg.querySelector("circle")?.parentElement;

    expect(ring()?.getAttribute("transform")).toBe("translate(300 400.5)");
    expect(ring()?.getAttribute("aria-hidden")).toBe("true");
    expect(ring()?.getAttribute("class")).toMatch(/ring/); // counter-scaled (SCSS)
    // Sized from the dot by CSS `r`; the attribute is the fallback.
    expect(svg.querySelector("circle")?.getAttribute("r")).toBe("9");
    // Order in the layer: gates, three bands of dots, the ring, the names.
    expect([...layer.children].indexOf(ring() as Element)).toBe(4);

    // Thera is in J-space, with no place on the map.
    rerender(
      <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} selected={31000005} />,
    );
    expect(ring()).toBeUndefined();
  });

  it("keeps a found system near the edge of the box within the zoom's bounds", () => {
    const edge = {
      ...universe,
      systems: [
        ...universe.systems,
        system(30000001, "Tanoo", 10000002, "high", { x: 100, y: 10 }),
      ],
    } as UniverseFile;
    const { container } = render(
      <UniverseMap
        universe={{ status: "ok", value: edge }}
        {...noPick}
        centreOn={{ id: 30000001 }}
      />,
      { wrapper: I18nProvider },
    );

    // Centred would be translate(-1900, 260); the top of the box stays at the top of the screen.
    expect(container.querySelector("svg[aria-label] > g")?.getAttribute("transform")).toBe(
      "translate(-1900,0) scale(24)",
    );
  });

  it("centres a found system at 24x, so its name shows", () => {
    const { svg, layer, rerender } = show();
    const centreOn = { id: 30000142 };

    rerender(
      <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} centreOn={centreOn} />,
    );
    // Jita (100, 200) at 24x lands on the middle of the box, (500, 500).
    expect(layer.getAttribute("transform")).toBe("translate(-1900,-4300) scale(24)");
    expect(names(svg)).toEqual(["Jita"]);

    // The same system again, after the map moved, is a new request.
    press("Reset zoom");
    rerender(
      <UniverseMap
        universe={{ status: "ok", value: universe }}
        {...noPick}
        centreOn={{ id: 30000142 }}
      />,
    );
    expect(layer.getAttribute("transform")).toBe("translate(-1900,-4300) scale(24)");
  });

  it("draws the gates in one path and the k-space systems in one path per band", () => {
    const paths = [...show().layer.querySelectorAll("path")];

    expect(paths.map((p) => [p.getAttribute("class"), p.getAttribute("d")])).toEqual([
      [expect.stringMatching(/gates/), "M100 200L300 400.5M500 520L300 400.5"],
      [expect.stringMatching(/dots.*high/), "M100 200h0"],
      [expect.stringMatching(/dots.*low/), "M300 400.5h0"],
      [expect.stringMatching(/dots.*null/), "M500 520h0"],
    ]);
  });

  it("draws four sovereignty dot paths in sovereignty mode and exposes the mode switch", () => {
    const onColorModeChange = vi.fn();
    const relations = new Map<number, DiplomacyRelation>([
      [30000142, "friendly"],
      [30002813, "hostile"],
    ]);
    const { layer } = show({
      colorMode: "sovereignty",
      onColorModeChange,
      sovereigntyRelations: relations,
      modeStatus: "ok",
    });

    const paths = [...layer.querySelectorAll("path")];
    expect(paths.map((p) => [p.getAttribute("class"), p.getAttribute("d")])).toEqual([
      [expect.stringMatching(/gates/), "M100 200L300 400.5M500 520L300 400.5"],
      [expect.stringMatching(/dots.*unheld/), "M500 520h0"],
      [expect.stringMatching(/dots.*neutral/), ""],
      [expect.stringMatching(/dots.*friendly/), "M100 200h0"],
      [expect.stringMatching(/dots.*hostile/), "M300 400.5h0"],
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(onColorModeChange).toHaveBeenCalledWith("security");
  });

  it("draws four activity dot paths in activity mode", () => {
    const activity = new Map<number, SystemActivityDto>([
      [
        30000142,
        {
          systemId: 30000142,
          shipJumps: 25,
          shipKills: 0,
          podKills: 0,
          npcKills: 0,
          observedAt: "2026-12-09T09:00:00.000Z",
        },
      ],
      [
        30002813,
        {
          systemId: 30002813,
          shipJumps: 10,
          shipKills: 3,
          podKills: 2,
          npcKills: 0,
          observedAt: "2026-12-09T09:00:00.000Z",
        },
      ],
    ]);
    const { layer } = show({
      colorMode: "activity",
      onColorModeChange: vi.fn(),
      activityBySystemId: activity,
      modeStatus: "ok",
    });

    const paths = [...layer.querySelectorAll("path")];
    expect(paths.map((p) => [p.getAttribute("class"), p.getAttribute("d")])).toEqual([
      [expect.stringMatching(/gates/), "M100 200L300 400.5M500 520L300 400.5"],
      [expect.stringMatching(/dots.*quiet/), "M500 520h0"],
      [expect.stringMatching(/dots.*busy/), "M100 200h0"],
      [expect.stringMatching(/dots.*hot/), ""],
      [expect.stringMatching(/dots.*flashpoint/), "M300 400.5h0"],
    ]);
  });

  it("draws dimmed base dots and confidence-scaled gang rings in threats mode, ignoring J-space", () => {
    const gangs: GangDto[] = [
      {
        id: "gang-1",
        memberCount: 6,
        memberIds: [1, 2, 3, 4, 5, 6],
        lastSystemId: 30002813,
        lastSystemName: "Tama",
        lastSeenAt: "2026-12-09T09:30:00.000Z",
        lastSource: "killmail",
        capabilities: ["interdictor"],
        confidence: 1,
        sightings: [],
      },
      {
        id: "gang-2",
        memberCount: 4,
        memberIds: [7, 8, 9, 10],
        lastSystemId: 30001000,
        lastSystemName: "Amamake",
        lastSeenAt: "2026-12-09T08:30:00.000Z",
        lastSource: "killmail",
        capabilities: [],
        confidence: 0.4,
        sightings: [],
      },
      {
        id: "gang-jspace",
        memberCount: 3,
        memberIds: [11, 12, 13],
        lastSystemId: 31000005, // J-space: left out
        lastSystemName: "Thera",
        lastSeenAt: "2026-12-09T09:30:00.000Z",
        lastSource: "killmail",
        capabilities: [],
        confidence: 0.9,
        sightings: [],
      },
    ];
    const { layer } = show({
      colorMode: "threats",
      onColorModeChange: vi.fn(),
      gangs,
      modeStatus: "ok",
    });

    const paths = [...layer.querySelectorAll("path")];
    expect(paths.map((p) => [p.getAttribute("class"), p.getAttribute("d")])).toEqual([
      [expect.stringMatching(/gates/), "M100 200L300 400.5M500 520L300 400.5"],
      [expect.stringMatching(/dots.*muted/), "M100 200h0M300 400.5h0M500 520h0"],
    ]);

    const markers = [...layer.querySelectorAll<SVGGElement>("[class*=gang-ring]")];
    expect(markers).toHaveLength(2);
    expect(markers[0]?.getAttribute("transform")).toBe("translate(300 400.5)");
    expect(markers[0]?.style.getPropertyValue("--gang-opacity")).toBe("1");
    expect(markers[1]?.getAttribute("transform")).toBe("translate(500 520)");
    expect(markers[1]?.style.getPropertyValue("--gang-opacity")).toBe("0.55");
    expect(markers[1]?.getAttribute("class")).not.toMatch(/gang-intel/);
  });

  it("draws the ring of a gang last seen by intel in the intel style", () => {
    const gang: GangDto = {
      id: "gang-1",
      memberCount: 3,
      memberIds: [1, 2, 3],
      lastSystemId: 30002813,
      lastSystemName: "Tama",
      lastSeenAt: "2026-12-09T09:30:00.000Z",
      lastSource: "intel",
      capabilities: [],
      confidence: 1,
      sightings: [],
    };
    const { layer } = show({
      colorMode: "threats",
      onColorModeChange: vi.fn(),
      gangs: [gang],
      modeStatus: "ok",
    });

    expect(layer.querySelector("[class*=gang-ring]")?.getAttribute("class")).toMatch(/gang-intel/);
  });

  it("zooms the map, not the page, for the wheel over the colour mode switch", () => {
    const { layer } = show({ colorMode: "security", onColorModeChange: vi.fn() });

    const scrolled = fireEvent.wheel(screen.getByRole("button", { name: "Sovereignty" }), {
      deltaY: -100,
      cancelable: true,
    });
    expect(scrolled).toBe(false);
    expect(layer.getAttribute("transform")).toMatch(/scale\(1\.5\)$/);
  });

  it("leaves the wheel to what keeps it over the map, such as the search results", () => {
    const { layer } = show({ search: <div data-keeps-wheel="">matches</div> });
    const before = layer.getAttribute("transform");

    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    act(() => {
      screen.getByText("matches").dispatchEvent(wheel);
    });

    expect(wheel.defaultPrevented).toBe(false); // so the list scrolls
    expect(layer.getAttribute("transform")).toBe(before);
  });

  it("draws the jump bridges in their own path right after the gates, leaving out J-space", () => {
    const { layer } = show({
      jumpBridges: [
        [30000142, 30001000],
        [30001000, 31000005], // left out: J-space is not on the map
      ],
    });

    const paths = [...layer.querySelectorAll("path")];
    expect(paths.map((p) => p.getAttribute("class"))).toEqual([
      expect.stringMatching(/gates/),
      expect.stringMatching(/jump-bridges/),
      expect.stringMatching(/dots.*high/),
      expect.stringMatching(/dots.*low/),
      expect.stringMatching(/dots.*null/),
    ]);
    expect(paths[1]?.getAttribute("d")).toMatch(/^M100 200Q[\d.]+ [\d.]+ 500 520$/);
    expect(paths[0]?.getAttribute("d")).toBe("M100 200L300 400.5M500 520L300 400.5");
  });

  it("draws no jump bridge path without a jump bridge on the map", () => {
    const { layer, rerender } = show({ jumpBridges: [[30001000, 31000005]] });

    expect(layer.querySelector("[class*=jump-bridges]")).toBeNull();
    rerender(<UniverseMap universe={{ status: "ok", value: universe }} {...noPick} />);
    expect(layer.querySelector("[class*=jump-bridges]")).toBeNull();
  });

  it("adds jump bridges that arrive later without centring on a found system again", () => {
    const centreOn = { id: 30000142 };
    const { svg, layer, rerender } = show({ centreOn });
    press("Reset zoom");
    const moved = layer.getAttribute("transform");

    rerender(
      <UniverseMap
        universe={{ status: "ok", value: universe }}
        {...noPick}
        centreOn={centreOn}
        jumpBridges={[[30000142, 30001000]]}
      />,
    );

    expect(svg.querySelector("[class*=jump-bridges]")?.getAttribute("d")).toMatch(
      /^M100 200Q[\d.]+ [\d.]+ 500 520$/,
    );
    expect(layer.getAttribute("transform")).toBe(moved);
  });

  // Wheel, drag and pinch belong to d3-zoom and are checked in the E2E test; the buttons use the
  // same zoom. The box is 1000 x 1000, so a button zooms around (500, 500).
  it("zooms the map layer with the buttons, between 1x and 54x, and resets", () => {
    const { svg, layer } = show();

    press("Zoom out");
    expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(1)");
    press("Zoom in");
    expect(layer.getAttribute("transform")).toBe("translate(-250,-250) scale(1.5)");
    // For the SCSS: the zoom undoes itself on the names, and the dots' diameter in pixels.
    expect(svg.style.getPropertyValue("--map-zoom")).toBe("1.5");
    expect(svg.style.getPropertyValue("--map-dot")).toBe("2");
    press("Zoom in", 10);
    expect(layer.getAttribute("transform")).toBe("translate(-26500,-26500) scale(54)");
    expect(svg.style.getPropertyValue("--map-dot")).toBe("10");
    // The reset goes to 24x, around the middle of the view.
    press("Reset zoom");
    expect(layer.getAttribute("transform")).toBe("translate(-11500,-11500) scale(24)");
  });

  it("resets to 24x around the ringed system", () => {
    const { svg, layer } = show({ selected: 30002813 });

    press("Zoom in");
    press("Reset zoom");
    // Tama (300, 400.5) in the middle of the box.
    expect(layer.getAttribute("transform")).toBe("translate(-6700,-9112) scale(24)");
    expect(names(svg)).toContain("Tama");
  });

  it("resets to 24x around the panned centre when no system is selected", async () => {
    const { svg, layer } = show();

    // 2.25x around (500, 500) -> translate(-625, -625); drag (+100, +50) -> translate(-525, -575).
    press("Zoom in", 2);
    mouse(svg, "mousedown", 500, 500);
    mouse(window, "mousemove", 600, 550);
    mouse(window, "mouseup", 600, 550);
    expect(layer.getAttribute("transform")).toBe("translate(-525,-575) scale(2.25)");
    // d3-drag swallows clicks on window until the next tick after a drag ends.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    // The point now in the middle of the box, (500, 500), stays there at 24x.
    const centreX = (500 - -525) / 2.25;
    const centreY = (500 - -575) / 2.25;
    press("Reset zoom");
    const after = transformOf(layer);
    expect(after.k).toBeCloseTo(24, 6);
    expect((500 - after.x) / after.k).toBeCloseTo(centreX, 6);
    expect((500 - after.y) / after.k).toBeCloseTo(centreY, 6);
  });

  // The test browser prefers reduced motion, so the zoom moves at once.
  it("zooms by one button step for one wheel notch: 100 px or 3 lines", () => {
    const { svg, layer } = show();

    fireEvent.wheel(svg, { deltaY: -100 });
    expect(layer.getAttribute("transform")).toMatch(/scale\(1\.5\)$/);
    fireEvent.wheel(svg, { deltaY: -3, deltaMode: 1 });
    expect(layer.getAttribute("transform")).toMatch(/scale\(2\.25\)$/);
  });

  it("counts a notch of 125 px or 111 px (display scaling, browser zoom) as one step", () => {
    const { svg, layer } = show();

    fireEvent.wheel(svg, { deltaY: -125 });
    expect(layer.getAttribute("transform")).toMatch(/scale\(1\.5\)$/);
    fireEvent.wheel(svg, { deltaY: -111 });
    expect(layer.getAttribute("transform")).toMatch(/scale\(2\.25\)$/);
  });

  it("keeps d3-zoom's rate for a trackpad's small steps", () => {
    const { svg, layer } = show();

    // d3-zoom's default: 2 ** (10 * 0.002).
    fireEvent.wheel(svg, { deltaY: -10 });
    const k = Number(/scale\(([\d.]+)\)$/.exec(layer.getAttribute("transform") ?? "")?.[1]);
    expect(k).toBeCloseTo(2 ** 0.02, 10);
  });

  it("zooms the map, not the page, for the wheel over the zoom buttons", () => {
    const { svg, layer } = show();
    const bubbled = vi.fn();
    const host = svg.parentElement?.parentElement;
    host?.addEventListener("wheel", bubbled);

    const scrolled = fireEvent.wheel(screen.getByRole("button", { name: "Zoom in" }), {
      deltaY: -100,
      cancelable: true,
    });
    expect(scrolled).toBe(false); // the default (scrolling) was prevented
    expect(layer.getAttribute("transform")).toMatch(/scale\(1\.5\)$/);
    // Both the original event (stopped at the frame) and the forwarded event (stopped by d3-zoom)
    // do not bubble to ancestors.
    expect(bubbled).not.toHaveBeenCalled();
    host?.removeEventListener("wheel", bubbled);
  });

  it("does not zoom on a double click, as a click picks a system", async () => {
    const { svg, layer } = show();

    fireEvent.doubleClick(svg);
    // d3-zoom's double-click zoom is a 250 ms transition; wait past it.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));

    expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(1)");
  });

  // jsdom does not lay out, so the whole 1000 x 1000 box is in view at one unit a pixel.
  it("names the regions below about 10.7x and every system in view from it", () => {
    const { svg } = show();

    // The Forge's name is at the mean of Jita and Tama, (200, 300.25).
    expect(names(svg)).toEqual(["The Forge", "Providence"]);
    expect(svg.querySelector("text")?.parentElement?.getAttribute("transform")).toBe(
      "translate(200 300.25)",
    );

    // Four presses (1.5x each) zoom to about 5x around (500, 500): only Providence (Amamake, at
    // (500, 520)) is still on the screen, and it is still named as a region.
    press("Zoom in", 4);
    expect(names(svg)).toEqual(["Providence"]);

    // The fifth (about 7.6x) is still below the threshold.
    press("Zoom in");
    expect(names(svg)).toEqual(["Providence"]);

    // The sixth (about 11.4x) passes it: Amamake is drawn at about (500, 728), Jita and Tama off
    // the screen.
    press("Zoom in");
    expect(names(svg)).toEqual(["Amamake"]);

    // Out again below the threshold: region names.
    press("Zoom out", 2);
    expect(names(svg)).toEqual(["Providence"]);
  });

  it("keeps the names out of the accessibility tree and out of the pointer's way", () => {
    const { svg } = show();
    const layer = svg.querySelector("text")?.closest("[aria-hidden]");

    expect(layer?.getAttribute("aria-hidden")).toBe("true");
    expect(layer?.getAttribute("class")).toMatch(/names/); // pointer-events: none (SCSS)
    expect(svg.style.getPropertyValue("--map-unit")).toBe("1");
    expect(svg.querySelectorAll("[tabindex]")).toHaveLength(0);
    expect(screen.getByRole("img", { name: "Universe map" })).toBe(svg);
  });

  /** Stands in for the browser's ResizeObserver: `resize` gives the svg a size, then reports it. */
  function fakeResizes() {
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    return (svg: SVGSVGElement, width: number, height: number) => {
      svg.getBoundingClientRect = () => ({ left: 0, top: 0, width, height }) as DOMRect;
      act(() => {
        for (const callback of observers) callback([], {} as ResizeObserver);
      });
    };
  }

  it("starts two zoom steps in from the whole universe, around its middle", () => {
    const { container } = render(
      <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} />,
      { wrapper: I18nProvider },
    );

    expect(container.querySelector("svg[aria-label] > g")?.getAttribute("transform")).toBe(
      "translate(-625,-625) scale(2.25)",
    );
  });

  it("keeps the scale on the screen when the svg changes size, cropping around the middle", () => {
    const resize = fakeResizes();
    vi.useFakeTimers();
    try {
      const { svg, layer } = show();
      const unit = () => svg.style.getPropertyValue("--map-unit");

      // The first size fits the box: 500 px of height for 1000 units, so 2 units a pixel.
      resize(svg, 800, 500);
      expect(unit()).toBe("2");
      expect(svg.getAttribute("viewBox")).toBe("-300 0 1600 1000");
      const transform = layer.getAttribute("transform");
      act(() => {
        vi.runAllTimers();
      });

      // Smaller, then larger: still 2 units a pixel around the box's middle.
      resize(svg, 400, 250);
      expect(svg.getAttribute("viewBox")).toBe("100 250 800 500");
      // The render that places the names waits.
      expect(vi.getTimerCount()).toBe(1);
      resize(svg, 1000, 1000);
      expect(svg.getAttribute("viewBox")).toBe("-500 -500 2000 2000");
      expect(unit()).toBe("2");
      expect(layer.getAttribute("transform")).toBe(transform);
      act(() => {
        vi.runAllTimers();
      });

      // Hidden (no size): everything stays as it was.
      resize(svg, 0, 0);
      expect(svg.getAttribute("viewBox")).toBe("-500 -500 2000 2000");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("fits the scale to the svg's size again at a reset", () => {
    const resize = fakeResizes();
    try {
      const { svg, layer } = show({ selected: 30002813 });
      resize(svg, 1000, 1000);
      resize(svg, 500, 500);
      expect(svg.getAttribute("viewBox")).toBe("250 250 500 500");

      press("Reset zoom");

      expect(svg.style.getPropertyValue("--map-unit")).toBe("2");
      expect(svg.getAttribute("viewBox")).toBe("0 0 1000 1000");
      // Tama (300, 400.5) in the middle at 24x.
      expect(layer.getAttribute("transform")).toBe("translate(-6700,-9112) scale(24)");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("can zoom out until the whole universe shows after the map got smaller", () => {
    const resize = fakeResizes();
    try {
      const { svg, layer } = show();
      resize(svg, 1000, 1000);
      resize(svg, 500, 500);

      press("Zoom out", 2);

      expect(transformOf(layer).k).toBe(0.5);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("pans just enough for the ringed system when the map gets lower", () => {
    const resize = fakeResizes();
    // One more system, near the top of the 1000 x 1000 box.
    const north = system(30000999, "North", 10000002, "null", { x: 500, y: 100 });
    try {
      const { container } = render(
        <UniverseMap
          universe={{
            status: "ok",
            value: { ...universe, systems: [...universe.systems, north] },
          }}
          {...noPick}
          selected={north.id}
        />,
        { wrapper: I18nProvider },
      );
      const svg = container.querySelector<SVGSVGElement>("svg[aria-label]");
      const layer = svg?.querySelector(":scope > g");
      if (!svg || !layer) throw new Error("no map");
      resize(svg, 1000, 1000);
      const before = transformOf(layer); // 2.25x around the middle: North is at y = -400
      press("Zoom out", 2); // 1x: North is at y = 100
      expect(before.k).toBe(2.25);
      const whole = transformOf(layer);

      // Lower, but the system is still well inside: nothing moves.
      resize(svg, 1000, 900);
      expect(transformOf(layer)).toEqual(whole);

      // So low that the system is above the top edge: it comes back to 24 px inside, and no further.
      resize(svg, 1000, 500);
      const after = transformOf(layer);
      expect(after.k).toBe(1);
      expect(100 + after.y).toBeCloseTo(250 + 24);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not render again for a gesture that moves nothing", () => {
    const onRender = vi.fn();
    render(
      <Profiler id="universe" onRender={onRender}>
        <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} />
      </Profiler>,
      { wrapper: I18nProvider },
    );
    press("Zoom out", 2); // to 1x
    const commits = onRender.mock.calls.length;

    // Already at 1x: d3-zoom still starts and ends a gesture, as it does for a click.
    press("Zoom out");
    press("Zoom out");

    expect(onRender).toHaveBeenCalledTimes(commits);
  });

  describe("without reduced motion", () => {
    const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

    function showGliding(
      customUniverse: UniverseFile = universe,
      props: Partial<Omit<ComponentProps<typeof UniverseMap>, "universe">> = {},
    ) {
      const onRender = vi.fn();
      const { container, rerender, unmount } = render(
        <Profiler id="universe" onRender={onRender}>
          <UniverseMap universe={{ status: "ok", value: customUniverse }} {...noPick} {...props} />
        </Profiler>,
        { wrapper: I18nProvider },
      );
      const svg = container.querySelector<SVGSVGElement>("svg[aria-label]");
      const layer = svg?.querySelector(":scope > g");
      if (!svg || !layer) throw new Error("no map");
      zoomOutToWhole(layer);
      // Glides only from here: the steps above are instant.
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query.includes("no-preference"),
      }));
      return { svg, layer, onRender, rerender, unmount, commits: onRender.mock.calls.length };
    }

    const scaleOf = (layer: Element) =>
      Number(/scale\(([\d.]+)\)/.exec(layer.getAttribute("transform") ?? "")?.[1]);

    it("lets go of a glide cancelled before it starts, so the names and the next step follow", async () => {
      try {
        const { svg, layer, onRender, commits } = showGliding();

        // The glide is scheduled, and a small wheel step (d3-zoom's own gesture) cancels it in the
        // same tick, before its first frame.
        press("Zoom in");
        fireEvent.wheel(svg, { deltaY: -10 });
        await wait(400);
        const k = scaleOf(layer);
        expect(k).toBeCloseTo(2 ** 0.02);
        expect(onRender).toHaveBeenCalledTimes(commits + 1); // the names, when the wheel ended

        // The next press counts from the zoom as it is, not from the cancelled glide's target.
        press("Zoom in");
        await wait(400);
        expect(scaleOf(layer)).toBeCloseTo(k * 1.5);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    /** A drag of the map by the mouse, 25 px to the right every 10 ms, released while moving. */
    async function drag(svg: SVGSVGElement) {
      mouse(svg, "mousedown", 500);
      for (let i = 1; i <= 5; i++) {
        await wait(10);
        mouse(window, "mousemove", 500 + 25 * i);
      }
      mouse(window, "mouseup", 625);
    }

    const translateX = (layer: Element) =>
      Number(/translate\(([-\d.]+),/.exec(layer.getAttribute("transform") ?? "")?.[1]);

    it("coasts on a little after a drag without changing scale, rendering only when it settles", async () => {
      let observer: MutationObserver | null = null;
      try {
        const { svg, layer, onRender, commits } = showGliding();
        press("Zoom in", 2); // room to pan
        await wait(300);
        const before = onRender.mock.calls.length;

        await drag(svg);
        const released = translateX(layer);
        const scales: number[] = [];
        observer = new MutationObserver(() => {
          scales.push(scaleOf(layer));
        });
        observer.observe(layer, { attributes: true, attributeFilter: ["transform"] });
        await wait(100);
        expect(translateX(layer)).toBeGreaterThan(released);
        expect(scaleOf(layer)).toBeCloseTo(2.25, 10);
        expect(onRender).toHaveBeenCalledTimes(before);

        await wait(400);
        observer.disconnect();
        const settled = translateX(layer);
        await wait(100);
        expect(translateX(layer)).toBe(settled);
        // panStraight keeps the zoom fixed throughout the coast instead of dipping out.
        expect(scales.length).toBeGreaterThan(0);
        for (const k of scales) expect(k).toBeCloseTo(2.25, 10);
        expect(onRender).toHaveBeenCalledTimes(before + 1);
        expect(commits).toBeLessThan(before);
      } finally {
        observer?.disconnect();
        vi.unstubAllGlobals();
      }
    });

    it("keeps tracking the target when consecutive zoom-outs hit 1x", async () => {
      try {
        const { layer, onRender } = showGliding();
        press("Zoom in", 2);
        await wait(300);
        const before = onRender.mock.calls.length;

        // Both the second and third zoom-outs target zoomIdentity (1x); wait for the third glide to
        // start and interrupt the second so it cannot clear the newer glide's target.
        press("Zoom out", 2);
        await wait(50);
        press("Zoom out");
        await wait(50);
        expect(onRender).toHaveBeenCalledTimes(before);

        // A zoom-in during the glide still counts from 1x, not from the mid-glide scale.
        press("Zoom in");
        await wait(350);
        expect(layer.getAttribute("transform")).toBe("translate(-250,-250) scale(1.5)");
        expect(onRender).toHaveBeenCalledTimes(before + 1);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("zooms from the current position, not the coast destination, while coasting", async () => {
      try {
        const { svg, layer } = showGliding();
        press("Zoom in", 2); // 2.25x, room to pan
        await wait(300);

        await drag(svg);
        const released = translateX(layer);
        await wait(50);
        const midX = translateX(layer);
        expect(midX).toBeGreaterThan(released);

        // Zooming by 1.5x around (500, 500) from midX lands at 1.5 * midX - 250.
        press("Zoom in");
        await wait(350);
        expect(scaleOf(layer)).toBeCloseTo(2.25 * 1.5);
        expect(translateX(layer)).toBeCloseTo(1.5 * midX - 250, 3);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("stops the coasting at the next press of the mouse", async () => {
      try {
        const { svg, layer } = showGliding();
        press("Zoom in", 2);
        await wait(300);

        await drag(svg);
        await wait(50);
        mouse(svg, "mousedown", 500);
        const held = translateX(layer);
        await wait(300);
        expect(translateX(layer)).toBe(held);
        mouse(window, "mouseup", 500);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("stops a running glide when the map goes away", async () => {
      const errors = vi.spyOn(console, "error");
      try {
        const { layer, unmount } = showGliding();

        press("Zoom in");
        await wait(50);
        const k = scaleOf(layer);
        unmount();
        await wait(300);

        expect(scaleOf(layer)).toBe(k);
        expect(errors).not.toHaveBeenCalled();
      } finally {
        errors.mockRestore();
        vi.unstubAllGlobals();
      }
    });

    it("glides a button zoom, rendering in React only when it ends", async () => {
      try {
        const { layer, onRender, commits } = showGliding();

        press("Zoom in");
        await wait(100); // halfway through the 200 ms glide
        const scale = Number(/scale\(([\d.]+)\)/.exec(layer.getAttribute("transform") ?? "")?.[1]);
        expect(scale).toBeGreaterThan(1);
        expect(scale).toBeLessThan(1.5);
        expect(onRender).toHaveBeenCalledTimes(commits);

        await wait(200);
        expect(layer.getAttribute("transform")).toBe("translate(-250,-250) scale(1.5)");
        expect(onRender).toHaveBeenCalledTimes(commits + 1);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("adds up wheel notches that come during a glide, around the pointer", async () => {
      try {
        const { svg, layer, onRender, commits } = showGliding();

        // jsdom does not lay out: the pointer at (0, 0) is the box's top-left corner.
        fireEvent.wheel(svg, { deltaY: -100 });
        await wait(50);
        fireEvent.wheel(svg, { deltaY: -100 });
        await wait(300);

        expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(2.25)");
        expect(onRender).toHaveBeenCalledTimes(commits + 1);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("does not re-render mid-glide when search pans far across the map at 16x", async () => {
      const farUniverse = {
        universeMapBox: { width: 1000, height: 1000 },
        regions: [{ id: 1, name: "The Forge" }],
        systems: [
          system(1, "Origin", 1, "high", { x: 500, y: 500 }),
          system(2, "FarOffscreen", 1, "high", { x: 600, y: 500 }),
        ],
        stargates: [],
      } as unknown as UniverseFile;
      try {
        const { svg, onRender, rerender } = showGliding(farUniverse, { centreOn: { id: 1 } });
        await wait(300);
        const before = onRender.mock.calls.length;

        // Centre on a system 2.4 screens away at the same 24x zoom: panStraight runs a glide at
        // constant scale, which must not refresh names until the glide finishes.
        rerender(
          <Profiler id="universe" onRender={onRender}>
            <UniverseMap
              universe={{ status: "ok", value: farUniverse }}
              {...noPick}
              centreOn={{ id: 2 }}
            />
          </Profiler>,
        );
        const afterProp = onRender.mock.calls.length;
        await wait(100);
        expect(onRender).toHaveBeenCalledTimes(afterProp);

        await wait(250);
        expect(onRender).toHaveBeenCalledTimes(afterProp + 1);
        expect(names(svg)).toContain("FarOffscreen");
        expect(before).toBeLessThan(afterProp);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("refreshes once mid-coast when inertia carries a 24x drag past the margin", async () => {
      const panUniverse = {
        universeMapBox: { width: 1000, height: 1000 },
        regions: [{ id: 1, name: "The Forge" }],
        systems: [
          system(1, "Origin", 1, "high", { x: 500, y: 500 }),
          system(2, "FarOffscreen", 1, "high", { x: 600, y: 500 }),
        ],
        stargates: [],
      } as unknown as UniverseFile;
      // d3-timer may still wait for a real frame from an earlier test; it must get it first.
      await wait(50);
      // Time moves only by hand: on a slow machine, real timers miss the middle of the coast.
      // d3-timer keeps the real performance object, so its now() is made to follow the fake Date
      // (faking "performance" would only swap the global object).
      const startedAt = performance.now();
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
      });
      const fakedAt = Date.now();
      const clock = vi
        .spyOn(performance, "now")
        .mockImplementation(() => startedAt + Date.now() - fakedAt);
      // One act per millisecond: within one act, React would merge the renders of many frames and
      // the render counts below would not see the extra ones.
      const advance = (ms: number) => {
        for (let i = 0; i < ms; i++) {
          act(() => {
            vi.advanceTimersByTime(1);
          });
        }
      };
      try {
        const { svg, onRender } = showGliding(panUniverse, { centreOn: { id: 1 } });
        advance(300);
        expect(names(svg)).toEqual(["Origin"]);
        const before = onRender.mock.calls.length;

        // Drag 920 px left (still inside the 1000 px margin), ending fast so inertia coasts past
        // the 1-screen margin.
        mouse(svg, "mousedown", 1000);
        mouse(window, "mousemove", 330);
        for (let i = 1; i <= 5; i++) {
          advance(10);
          mouse(window, "mousemove", 330 - 50 * i);
        }
        expect(onRender).toHaveBeenCalledTimes(before);
        mouse(window, "mouseup", 80);

        // Mid-coast: past the margin, FarOffscreen is named before the coast finishes.
        advance(120);
        expect(names(svg)).toContain("FarOffscreen");
        expect(onRender).toHaveBeenCalledTimes(before + 1);

        // Coast settles and recentres the buffer.
        advance(400);
        expect(onRender).toHaveBeenCalledTimes(before + 2);
      } finally {
        // d3-timer must get its last frame, or it waits for it for the rest of the file.
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        clock.mockRestore();
        vi.unstubAllGlobals();
      }
    });
  });

  it("names systems in the margin around the screen and refreshes once mid-drag when leaving it", async () => {
    // At 24x around (500, 500) in a 1000 x 1000 box: Origin is at 500, NearOffscreen at 1500
    // (0.5 screen past the right edge, inside the 1-screen margin), and FarOffscreen at 2900
    // (beyond the initial margin, entering the new margin once dragged past 1000 px).
    const panUniverse = {
      universeMapBox: { width: 1000, height: 1000 },
      regions: [{ id: 1, name: "The Forge" }],
      systems: [
        system(1, "Origin", 1, "high", { x: 500, y: 500 }),
        system(2, "NearOffscreen", 1, "high", { x: 500 + 1000 / 24, y: 500 }),
        system(3, "FarOffscreen", 1, "high", { x: 600, y: 500 }),
      ],
      stargates: [],
    } as unknown as UniverseFile;
    const onRender = vi.fn();
    const { container } = render(
      <Profiler id="universe" onRender={onRender}>
        <UniverseMap
          universe={{ status: "ok", value: panUniverse }}
          {...noPick}
          centreOn={{ id: 1 }}
        />
      </Profiler>,
      { wrapper: I18nProvider },
    );
    const svg = container.querySelector<SVGSVGElement>("svg[aria-label]");
    if (svg === null) throw new Error("no svg");

    // NearOffscreen is already named before dragging; FarOffscreen is outside the initial margin.
    expect(names(svg)).toEqual(["Origin", "NearOffscreen"]);
    const before = onRender.mock.calls.length;

    // Drag 600 px left (inside the 1000 px margin): no React render during the drag.
    mouse(svg, "mousedown", 800);
    mouse(window, "mousemove", 500);
    mouse(window, "mousemove", 200);
    expect(onRender).toHaveBeenCalledTimes(before);

    // Drag past 1000 px (-1050 px): crosses the margin and refreshes once, picking up FarOffscreen.
    mouse(window, "mousemove", -250);
    expect(onRender).toHaveBeenCalledTimes(before + 1);
    expect(names(svg)).toContain("FarOffscreen");

    // Further movement stays inside the re-centred margin: no additional render mid-drag.
    mouse(window, "mousemove", -500);
    expect(onRender).toHaveBeenCalledTimes(before + 1);

    // Releasing ends the drag and re-centres the buffer around the resting view.
    mouse(window, "mouseup", -500);
    expect(onRender).toHaveBeenCalledTimes(before + 2);
    // Let d3-zoom remove its post-drag click suppressor on window before the next test.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  });

  it("does not refresh mid-drag in region mode even after dragging more than a screen", async () => {
    const onRender = vi.fn();
    const { container } = render(
      <Profiler id="universe" onRender={onRender}>
        <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} />
      </Profiler>,
      { wrapper: I18nProvider },
    );
    const svg = container.querySelector<SVGSVGElement>("svg[aria-label]");
    if (svg === null) throw new Error("no svg");
    press("Zoom in", 3); // ~7.6x: still region mode, plenty of room to pan > 1000 px
    const before = onRender.mock.calls.length;

    mouse(svg, "mousedown", 1500);
    mouse(window, "mousemove", 900);
    mouse(window, "mousemove", 200);
    expect(onRender).toHaveBeenCalledTimes(before);

    mouse(window, "mouseup", 200);
    expect(onRender).toHaveBeenCalledTimes(before + 1);
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  });

  describe("where it was left", () => {
    const layerOf = (props: Partial<ComponentProps<typeof UniverseMap>> = {}) => {
      const view = render(
        <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} {...props} />,
        { wrapper: I18nProvider },
      );
      const layer = view.container.querySelector("svg[aria-label] > g");
      if (!layer) throw new Error("no map");
      return { ...view, layer };
    };

    it("opens there again", () => {
      const first = layerOf();
      press("Zoom in", 3);
      const left = first.layer.getAttribute("transform");
      first.unmount();

      expect(layerOf().layer.getAttribute("transform")).toBe(left);
    });

    it("remembers nothing until the map is moved", () => {
      layerOf();

      expect(localStorage.getItem("yomawari.map-view")).toBeNull();
    });

    it("goes to the character at 24x when following, whatever zoom it was left at", () => {
      localStorage.setItem("yomawari.map-view", '{"k":54,"x":-100,"y":-200}');
      const player = {
        status: "located",
        source: "esi",
        observedAt: 0,
        systemId: 30002813,
      } as const;
      const { layer } = layerOf({ player, following: true });

      const { x, y, k } = transformOf(layer);
      expect(k).toBeCloseTo(24);
      expect(x + 300 * k).toBeCloseTo(500);
      expect(y + 400.5 * k).toBeCloseTo(500);
    });

    it("stays there when not following, wherever the character is", () => {
      localStorage.setItem("yomawari.map-view", '{"k":54,"x":-100,"y":-200}');
      const { layer } = layerOf({
        player: { status: "located", source: "esi", observedAt: 0, systemId: 30002813 },
      });

      expect(layer.getAttribute("transform")).toBe("translate(-100,-200) scale(54)");
    });
  });

  describe("the player", () => {
    const at = (systemId: number) =>
      ({ status: "located", source: "esi", observedAt: 0, systemId }) as const;
    const marker = () => screen.queryByTestId("pilot-marker");
    /** The logged-in character in `systemId`, both as the player and as the marked pilot. */
    const marked = (systemId: number) => ({
      player: at(systemId),
      pilots: [{ characterId: 91000001, name: "Some Pilot", systemId }],
    });
    const toggle = () => screen.queryByRole("button", { name: "Follow my location" });
    const onFollowingChange = () => {};

    function again(
      rerender: ReturnType<typeof show>["rerender"],
      props: Partial<Omit<ComponentProps<typeof UniverseMap>, "universe">>,
    ) {
      rerender(<UniverseMap universe={{ status: "ok", value: universe }} {...noPick} {...props} />);
    }

    it("is marked on top of the names, and named in text", () => {
      const { layer } = show({ ...marked(30002813), onFollowingChange });

      expect(layer.lastElementChild).toBe(marker());
      expect(marker()?.getAttribute("transform")).toBe("translate(300 400.5)");
      expect(screen.getByRole("status").textContent).toBe("Some Pilot is in Tama.");
    });

    it("draws both pilots at the same system without overlapping their name rows", () => {
      show({
        pilots: [
          { characterId: 91000001, name: "Some Pilot", systemId: 30002813 },
          { characterId: 91000002, name: "Other Pilot", systemId: 30002813 },
        ],
      });
      const [first, second] = screen.getAllByTestId("pilot-marker");
      expect(first?.getAttribute("transform")).toBe("translate(300 400.5)");
      expect(second?.getAttribute("transform")).toBe("translate(300 400.5)");
      expect(first?.querySelector("text")?.getAttribute("y")).not.toBe(
        second?.querySelector("text")?.getAttribute("y"),
      );
      expect(screen.queryByText("Some Pilot is in Tama.")).not.toBeNull();
      expect(screen.queryByText("Other Pilot is in Tama.")).not.toBeNull();
    });

    it("has no marker and no toggle while the place is unknown", () => {
      show({ onFollowingChange });

      expect(marker()).toBeNull();
      expect(toggle()).toBeNull();
      expect(screen.queryByRole("status")).toBeNull();
    });

    it.each([
      [31000005, "You are in Thera, which is not on the universe map."],
      [32000001, "You are in a system that is not on the universe map."],
    ])("says so instead of a marker off the map (%i)", (systemId, text) => {
      const { layer } = show({ ...marked(systemId), following: true, onFollowingChange });

      expect(marker()).toBeNull();
      expect(screen.getByRole("status").textContent).toBe(text);
      expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(1)");
      expect(toggle()).not.toBeNull();
    });

    it("hints at logging in again when the scope is missing", () => {
      show({ player: { status: "scopeMissing" }, onFollowingChange });

      expect(screen.getByRole("link", { name: "Log in again" })).toBeTruthy();
      expect(toggle()).toBeNull();
    });

    it("centres on the player at 24x from far out, then keeps the zoom as it moves", () => {
      const { layer, rerender } = show({ player: at(30002813), following: true });
      const first = transformOf(layer);
      expect(first.k).toBeCloseTo(24);
      expect(first.x + 300 * first.k).toBeCloseTo(500);
      expect(first.y + 400.5 * first.k).toBeCloseTo(500);

      press("Zoom in");
      again(rerender, { player: at(30001000), following: true });

      const moved = transformOf(layer);
      expect(moved.k).toBeCloseTo(36);
      expect(moved.x + 500 * moved.k).toBeCloseTo(500);
      expect(moved.y + 520 * moved.k).toBeCloseTo(500);
    });

    it("keeps a zoom chosen before the character was located", () => {
      const { layer, rerender } = show({ following: true });
      press("Zoom in", 4); // about 5x: room to centre on the character
      const chosen = transformOf(layer).k;

      again(rerender, { player: at(30002813), following: true });

      const moved = transformOf(layer);
      expect(moved.k).toBeCloseTo(chosen);
      expect(moved.x + 300 * moved.k).toBeCloseTo(500);
    });

    it("stays put when the same place is reported again", () => {
      const { layer, rerender } = show({ player: at(30002813), following: true });
      press("Zoom out");
      const before = layer.getAttribute("transform");

      again(rerender, { player: at(30002813), following: true });

      expect(layer.getAttribute("transform")).toBe(before);
    });

    it("never moves the map while not following, and goes there when switched on", () => {
      const { layer, rerender } = show({ player: at(30002813) });
      again(rerender, { player: at(30001000) });
      expect(layer.getAttribute("transform")).toBe("translate(0,0) scale(1)");

      again(rerender, { player: at(30001000), following: true });
      expect(transformOf(layer).k).toBeCloseTo(24);
    });

    it("stops following when a drag moves the map, and says so only when the drag ends", () => {
      const change = vi.fn();
      const { svg } = show({ player: at(30002813), following: true, onFollowingChange: change });

      mouse(svg, "mousedown", 500);
      mouse(window, "mousemove", 560);
      expect(change).not.toHaveBeenCalled();
      mouse(window, "mouseup", 560);

      expect(change.mock.calls).toEqual([[false]]);
    });

    it.each<[string, ComponentProps<typeof UniverseMap>["player"]]>([
      ["unknown (logged out)", { status: "unknown" }],
      ["not granted", { status: "scopeMissing" }],
    ])("leaves the choice alone on a drag while the place is %s", (_, player) => {
      const change = vi.fn();
      const { svg } = show({
        ...(player && { player }),
        following: true,
        onFollowingChange: change,
      });
      press("Zoom in", 2); // room to pan

      mouse(svg, "mousedown", 500);
      mouse(window, "mousemove", 560);
      mouse(window, "mouseup", 560);

      expect(change).not.toHaveBeenCalled();
    });

    it("waits for the button to come up before moving to a new system", () => {
      const change = vi.fn();
      const props = { following: true, onFollowingChange: change };
      const { svg, layer, rerender } = show({ ...props, player: at(30002813) });
      const before = layer.getAttribute("transform");

      mouse(svg, "mousedown", 500);
      again(rerender, { ...props, player: at(30001000) });
      expect(layer.getAttribute("transform")).toBe(before);
      mouse(window, "mouseup", 500);

      const moved = transformOf(layer);
      expect(moved.x + 500 * moved.k).toBeCloseTo(500);
      expect(moved.y + 520 * moved.k).toBeCloseTo(500);
      expect(change).not.toHaveBeenCalled();
    });

    it("does not move after the release of a drag, even if the system changed during it", () => {
      const change = vi.fn();
      const props = { following: true, onFollowingChange: change };
      const { svg, layer, rerender } = show({ ...props, player: at(30002813) });

      mouse(svg, "mousedown", 500);
      mouse(window, "mousemove", 560);
      const dragged = layer.getAttribute("transform");
      again(rerender, { ...props, player: at(30001000) });
      mouse(window, "mouseup", 560);

      expect(layer.getAttribute("transform")).toBe(dragged);
      expect(change.mock.calls).toEqual([[false]]);
    });

    it("keeps following after a click that shakes a little, and after a zoom", () => {
      const change = vi.fn();
      const { svg } = show({ player: at(30002813), following: true, onFollowingChange: change });

      mouse(svg, "mousedown", 500);
      mouse(window, "mousemove", 503);
      mouse(window, "mouseup", 503);
      press("Zoom in");

      expect(change).not.toHaveBeenCalled();
    });
  });

  it("renders in React once per gesture, when it ends, and not during it", () => {
    // d3-zoom ends a wheel gesture 150 ms after the last wheel event.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const onRender = vi.fn();
      const { container } = render(
        <Profiler id="universe" onRender={onRender}>
          <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} />
        </Profiler>,
        { wrapper: I18nProvider },
      );
      const svg = container.querySelector<SVGSVGElement>("svg[aria-label]");
      if (svg === null) throw new Error("no svg");
      const commits = onRender.mock.calls.length;

      fireEvent.wheel(svg, { deltaY: -100 });
      fireEvent.wheel(svg, { deltaY: -100 });
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(svg.querySelector("g")?.getAttribute("transform")).not.toBe("translate(0,0) scale(1)");
      expect(onRender).toHaveBeenCalledTimes(commits);

      act(() => {
        vi.advanceTimersByTime(50);
      });
      expect(onRender).toHaveBeenCalledTimes(commits + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("UniverseMap reports", () => {
  const now = 10_000_000;
  const enemies = {
    at: now - 120_000,
    count: 1,
    ships: [],
    pilots: [],
  };
  const reports = [
    { systemId: 30000142, enemies, losses: null },
    { systemId: 31000005, enemies, losses: null }, // J-space
  ];

  it("marks the reported systems on the map and says it beside the map", () => {
    const { svg } = show({ reports, now });

    expect(svg.querySelectorAll("[data-system]")).toHaveLength(1);
    const list = screen.getByRole("list", { name: "Reports from the last 10 minutes" });
    expect(list.textContent).toBe("Jita: 1 enemy pilot, 2 min ago.");
  });

  it("marks a system that only intel reported, and says so", () => {
    const intel = { ...enemies, count: 0, id: "a", notVisible: true };
    const { svg } = show({
      reports: [{ systemId: 30000142, enemies: null, losses: null, intel }],
      now,
    });

    expect(svg.querySelectorAll("[data-system]")).toHaveLength(1);
    expect(screen.getByRole("list", { name: /^Reports/ }).textContent).toBe(
      "Jita: intel of enemies, number unknown, 2 min ago. No visual.",
    );
  });
});

describe("UniverseMap cards", () => {
  const reports = [
    {
      systemId: 30000142,
      enemies: { at: 0, count: 1, ships: [], pilots: [] },
      losses: null,
    },
  ];
  const onPick = vi.fn();

  function hover(svg: SVGSVGElement, x: number, y: number, init: PointerEventInit = {}) {
    fireEvent.pointerMove(svg, { clientX: x, clientY: y, pointerType: "mouse", ...init });
    act(() => {
      vi.advanceTimersByTime(300);
    });
  }

  beforeEach(() => {
    // After a drag, d3-zoom swallows the next click until a timeout, which the fake timers of the
    // drag specs above never run.
    select(window).on("click.drag", null);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the card of the system under a resting mouse, and hides it off the map", () => {
    const { svg } = show({ reports, now: 0 });

    hover(svg, 300, 400); // Tama, with nothing reported
    expect(screen.getByRole("tooltip").textContent).toContain("Tama");
    expect(screen.getByRole("tooltip").textContent).toContain("Not all reports");

    hover(svg, 800, 800);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows no card to a finger or while a button is down", () => {
    const { svg } = show({ reports, now: 0 });

    hover(svg, 100, 200, { pointerType: "touch" });
    hover(svg, 100, 200, { buttons: 1 });

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows the card of a reported system on keyboard focus, and selects it", () => {
    show({ reports, now: 0, onPick });
    const button = screen.getByRole("button", { name: /Jita: 1 enemy pilot/ });

    act(() => {
      button.focus();
    });
    expect(screen.getByRole("tooltip").textContent).toContain("Jita");
    expect(button.getAttribute("aria-describedby")).toBe(screen.getByRole("tooltip").id);

    fireEvent.click(button);
    expect(onPick).toHaveBeenCalledWith(30000142);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("UniverseMap system menu", () => {
  const menu = () => ({
    characters: [{ id: 90000001, name: "Test Pilot", online: true }],
    refresh: vi.fn(),
    send: vi.fn(),
    copyName: vi.fn(),
  });
  const title = () => screen.queryByRole("menu")?.textContent;

  it("opens on a right-click for the nearest system, and not away from all", () => {
    const { svg } = show({ menu: menu() });

    fireEvent.contextMenu(svg, { clientX: 700, clientY: 100 });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.contextMenu(svg, { clientX: 107, clientY: 193 });
    expect(title()).toContain("Jita");
    expect(title()).toContain("The Forge");
  });

  it.each([
    ["ContextMenu", {}],
    ["F10", { shiftKey: true }],
  ])("opens for the ringed system by the %s key", (key, init) => {
    const actions = menu();
    const { svg } = show({ menu: actions, selected: 30001000 });

    expect(svg.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(svg, { key, ...init });

    expect(title()).toContain("Amamake");
    expect(actions.send).not.toHaveBeenCalled();
  });

  it("opens nothing by key without a selected system", () => {
    const { svg } = show({ menu: menu() });

    fireEvent.keyDown(svg, { key: "F10", shiftKey: true });
    fireEvent.keyDown(svg, { key: "F10" });

    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens after a long press by touch", () => {
    vi.useFakeTimers();
    const { svg } = show({ menu: menu() });

    fireEvent.pointerDown(svg, { pointerType: "touch", clientX: 300, clientY: 400 });
    act(() => {
      vi.advanceTimersByTime(700);
    });

    expect(title()).toContain("Tama");
    vi.useRealTimers();
  });

  it("has no menu without actions", () => {
    const { svg } = show({ selected: 30001000 });

    fireEvent.contextMenu(svg, { clientX: 107, clientY: 193 });
    fireEvent.keyDown(svg, { key: "F10", shiftKey: true });

    expect(screen.queryByRole("menu")).toBeNull();
    expect(svg.getAttribute("tabindex")).toBeNull();
  });
});

describe("UniverseMap target mark", () => {
  const menu = () => ({
    characters: [{ id: 90000001, name: "Test Pilot", online: true }],
    refresh: vi.fn(),
    send: vi.fn(),
    copyName: vi.fn(),
  });
  const marked = () => screen.queryByTestId("target-marker")?.textContent ?? null;
  const move = (svg: SVGSVGElement, clientX: number, clientY: number, init = {}) =>
    fireEvent.pointerMove(svg, { clientX, clientY, pointerType: "mouse", ...init });

  it("marks the system under the mouse, by the reach of a click, and shows a pointer", () => {
    const { svg } = show();

    move(svg, 107, 193);
    expect(marked()).toBe("Jita");
    expect(svg.hasAttribute("data-target")).toBe(true);

    move(svg, 700, 100);
    expect(marked()).toBeNull();
    expect(svg.hasAttribute("data-target")).toBe(false);

    move(svg, 300, 400);
    fireEvent.pointerLeave(svg);
    expect(marked()).toBeNull();
  });

  it("marks nothing for a finger or while a button is down", () => {
    const { svg } = show();

    move(svg, 100, 200, { pointerType: "touch" });
    move(svg, 100, 200, { buttons: 1 });

    expect(marked()).toBeNull();
  });

  it("marks what is under a resting mouse after the map has moved", () => {
    const { svg } = show();

    move(svg, 500, 500); // 28 px from Amamake, out of reach
    expect(marked()).toBeNull();

    press("Zoom in", 8); // around the middle of the box, so Amamake moves far off
    expect(marked()).toBeNull();

    press("Zoom out", 8);
    move(svg, 500, 520);
    press("Zoom in");
    press("Zoom out");
    expect(marked()).toBe("Amamake");
  });

  it("keeps the menu's system marked while it is open, also opened by the keyboard", () => {
    const { svg } = show({ menu: menu(), selected: 30001000 });

    move(svg, 100, 200);
    fireEvent.keyDown(svg, { key: "F10", shiftKey: true });
    expect(marked()).toBe("Amamake");

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(marked()).toBeNull();
  });

  it("does not render the map as the mouse moves over it", () => {
    const onRender = vi.fn();
    const { container } = render(
      <Profiler id="map" onRender={onRender}>
        <UniverseMap universe={{ status: "ok", value: universe }} {...noPick} />
      </Profiler>,
      { wrapper: I18nProvider },
    );
    const svg = container.querySelector<SVGSVGElement>("svg[aria-label]");
    if (!svg) throw new Error("no map");
    onRender.mockClear();

    move(svg, 700, 100);
    move(svg, 710, 110);

    expect(onRender).not.toHaveBeenCalled();
  });
});
