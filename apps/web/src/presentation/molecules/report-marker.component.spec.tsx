import { render } from "@testing-library/react";
import { type ComponentProps } from "react";
import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import type { ReportPilot, Sighting } from "../../domain/report.value";
import { I18nProvider } from "../providers/i18n.provider";
import { ReportMarker } from "./report-marker.component";

const NOW = 10_000_000;
const pilot = (characterId: number, shipGroupId: number) =>
  ({ characterId, shipGroupId }) as ReportPilot;

function side(pilots: ReportPilot[], minutesAgo = 2): Sighting {
  return {
    at: NOW - minutesAgo * 60_000,
    count: pilots.length,
    ships: pilots.map(({ shipGroupId }) => ({
      shipTypeId: null,
      shipGroupId,
      shipName: null,
      count: 1,
    })),
    pilots,
  };
}

function show(
  enemies: Sighting | null,
  losses: Sighting | null = null,
  props: Partial<ComponentProps<typeof ReportMarker>> = {},
) {
  const { container } = render(
    <svg>
      <ReportMarker
        report={{ systemId: 30000142, enemies, losses }}
        now={NOW}
        minutes={15}
        x={1}
        y={2}
        detailed
        orbiting
        {...props}
      />
    </svg>,
    { wrapper: I18nProvider },
  );
  return {
    container,
    moving: () => container.querySelector("[class*=orbiting]") !== null,
    texts: () => [...container.querySelectorAll("text")].map((text) => text.textContent),
    classes: () =>
      [...container.querySelectorAll("[data-ship-class]")].map((p) =>
        p.getAttribute("data-ship-class"),
      ),
  };
}

beforeEach(() => {
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ReportMarker", () => {
  it("shows one icon per enemy and says how many and how long ago", () => {
    const { texts, classes, moving } = show(side([pilot(1, 25), pilot(2, 26)]));

    expect(classes()).toEqual(["frigate", "cruiser"]);
    expect(texts()).toEqual(["2 pilots · 2:00"]);
    expect(moving()).toBe(true);
  });

  it("shows icons for ships with nobody named", () => {
    const ships = [{ shipTypeId: null, shipGroupId: 419, shipName: "Hurricane", count: 3 }];

    const { classes, texts } = show({ at: NOW, count: 3, ships, pilots: [] });

    expect(classes()).toEqual(["battlecruiser", "battlecruiser", "battlecruiser"]);
    expect(texts()).toEqual(["3 pilots · 0:00"]);
  });

  it("shows a number from six pilots on", () => {
    const pilots = [25, 25, 25, 26, 26, 27].map((group, i) => pilot(i, group));

    const { texts, classes } = show(side(pilots));

    expect(classes()).toEqual([]);
    expect(texts()).toEqual(["6", "6 pilots · 2:00"]);
  });

  it("stands still when the sighting is stale or it is not one of the moving ones", () => {
    expect(show(side([pilot(1, 25)], 13)).moving()).toBe(false);
    expect(show(side([pilot(1, 25)]), null, { orbiting: false }).moving()).toBe(false);
  });

  it("shows enemies' losses with the lost ship's class, without a ring", () => {
    const { container, classes, texts } = show(null, side([pilot(3, 27)]));

    expect(classes()).toEqual(["battleship"]);
    expect(texts()).toEqual([]);
    // Only the disc behind the lost ship.
    expect(container.querySelectorAll("circle")).toHaveLength(1);
  });

  it("is only a dot when zoomed far out", () => {
    const { container, classes, texts } = show(side([pilot(1, 25)]), null, { detailed: false });

    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expect(classes()).toEqual([]);
    expect(texts()).toEqual([]);
  });
});

describe("ReportMarker with intel", () => {
  const intel = (count: number, notVisible = false) => ({
    ...side([]),
    at: NOW - 60_000,
    count,
    id: "a",
    notVisible,
  });
  const showIntel = (value: ReturnType<typeof intel>, enemies: Sighting | null = null) =>
    show(enemies, null, { report: { systemId: 30000142, enemies, losses: null, intel: value } });
  const dashed = (container: HTMLElement) => container.querySelector("[class*=intel]") !== null;

  it("has a dashed ring, an icon of no class for each one, and says nv", () => {
    const { container, classes, texts } = showIntel(intel(2, true));

    expect(dashed(container)).toBe(true);
    expect(classes()).toEqual(["unknown", "unknown"]);
    expect(texts()).toEqual(["2 pilots · 1:00 · nv"]);
  });

  it("shows a question mark when the number is not known", () => {
    expect(showIntel(intel(0)).texts()).toEqual(["?", "intel · 1:00"]);
  });

  it("shows the killmails instead when they are newer", () => {
    const { container, classes } = showIntel(intel(3), { ...side([pilot(1, 25)]), at: NOW });

    expect(dashed(container)).toBe(false);
    expect(classes()).toEqual(["frigate"]);
  });
});
