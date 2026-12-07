import { describe, expect, it } from "vitest";
import {
  type MapView,
  type NamedPoint,
  regionPoints,
  sameView,
  screenArea,
  SYSTEM_NAMES_FROM,
  universeNames,
} from "./universe-names.service";

/** A 1000 x 1000 box drawn 1000 px wide, so one box unit is one screen pixel. */
function view(k: number, x = 0, y = 0): MapView {
  return { k, x, y, unit: 1, area: { left: 0, top: 0, width: 1000, height: 1000 } };
}

const ids = ({ names }: { names: NamedPoint[] }) => names.map(({ id }) => id);

describe("regionPoints", () => {
  it("puts each region at the mean of its systems, with their count", () => {
    const regions = [
      { id: 1, name: "The Forge" },
      { id: 2, name: "Empty" },
      { id: 3, name: "Delve" },
    ];
    const systems = [
      { regionId: 1, x: 0, y: 0 },
      { regionId: 1, x: 100, y: 50 },
      { regionId: 3, x: 400, y: 400 },
    ];

    expect(regionPoints(regions, systems)).toEqual([
      { id: 1, name: "The Forge", x: 50, y: 25, systems: 2 },
      { id: 3, name: "Delve", x: 400, y: 400, systems: 1 },
    ]);
  });
});

describe("screenArea", () => {
  const box = { width: 1000, height: 1000 };

  it("adds the map beside the box on a wide screen", () => {
    // 2000 x 500 px: the box is 500 px tall, so 2 units a pixel and 4000 units across.
    expect(screenArea(box, { width: 2000, height: 500 })).toEqual({
      unit: 2,
      area: { left: -1500, top: 0, width: 4000, height: 1000 },
    });
  });

  it("adds the map above and below the box on a tall screen", () => {
    expect(screenArea(box, { width: 250, height: 500 })).toEqual({
      unit: 4,
      area: { left: 0, top: -500, width: 1000, height: 2000 },
    });
  });

  it("is the box itself when the screen has its shape", () => {
    expect(screenArea(box, { width: 500, height: 500 })).toEqual({
      unit: 2,
      area: { left: 0, top: 0, width: 1000, height: 1000 },
    });
  });

  it("is the whole box, one unit a pixel, for an svg with no size", () => {
    expect(screenArea(box, { width: 0, height: 0 })).toEqual({
      unit: 1,
      area: { left: 0, top: 0, width: 1000, height: 1000 },
    });
  });
});

describe("sameView", () => {
  it("compares the zoom, the unit and the area", () => {
    expect(sameView(view(2, 10, 20), view(2, 10, 20))).toBe(true);
    expect(sameView(view(2, 10, 20), view(2, 10, 21))).toBe(false);
    expect(sameView(view(2), { ...view(2), unit: 2 })).toBe(false);
    expect(sameView(view(2), { ...view(2), area: { ...view(2).area, width: 999 } })).toBe(false);
  });
});

describe("universeNames", () => {
  const region = (id: number, name: string, x: number, systems: number) => ({
    id,
    name,
    x,
    y: 250,
    systems,
  });

  it("names regions below 4x, larger regions first, and hides region names that overlap", () => {
    // "Catch" (5 x 13 x 0.65 + 3 = about 45 px wide) centred at 500 reaches 477-523, so a
    // region at 540 overlaps it and one at 600 does not.
    const regions = [
      region(1, "Catch", 500, 50),
      region(2, "Delve", 540, 90),
      region(3, "Fade", 600, 10),
    ];

    const names = universeNames(view(1), regions, []);

    expect(names.kind).toBe("region");
    expect(ids(names)).toEqual([2, 3]);
  });

  it("breaks ties between regions of the same size by name, then id", () => {
    const names = universeNames(
      view(1),
      [
        region(2, "Bb", 500, 10),
        region(1, "Aa", 510, 10),
        region(4, "Cc", 800, 10),
        region(3, "Cc", 805, 10),
      ],
      [],
    );

    expect(ids(names)).toEqual([1, 3]);
  });

  it("leaves out region names out of view or cut by its edge", () => {
    // Zoomed 2x around the box's top left: the region at 900 is drawn at 1800, off the screen,
    // and the one at 5 at 10, so its name would stick out on the left.
    const names = universeNames(
      view(2),
      [region(1, "Near", 100, 1), region(2, "Far", 900, 1), region(3, "Edge", 5, 1)],
      [],
    );

    expect(ids(names)).toEqual([1]);
  });

  const system = (id: number, name: string, x: number, y: number) => ({ id, name, x, y });

  it("counts a zoom a hair under 4x (wheel rounding) as 4x", () => {
    const names = universeNames(view(3.9999), [region(1, "Region", 100, 1)], []);

    expect(names.kind).toBe("system");
    expect(universeNames(view(3.99), [region(1, "Region", 100, 1)], []).kind).toBe("region");
  });

  it("names the systems in view from 4x, and no regions", () => {
    // At 4x a point p is drawn at 4p, so only systems below 250 (plus the margin) are in view.
    const names = universeNames(
      view(SYSTEM_NAMES_FROM),
      [region(1, "Region", 100, 1)],
      [system(10, "Jita", 50, 50), system(11, "Perimeter", 150, 50), system(12, "Amarr", 900, 900)],
    );

    expect(names.kind).toBe("system");
    expect(names.names).toEqual([
      { id: 10, name: "Jita", x: 50, y: 50 },
      { id: 11, name: "Perimeter", x: 150, y: 50 },
    ]);
  });

  it("hides a system name over another name or a dot, taking turns by name then id", () => {
    // Drawn at 4x: Bravo's name (36 px wide at 400) runs 382-418 and Alpha's (at 410) 392-428;
    // Alpha's turn comes first, so Bravo's name is hidden. Charlie's dot at (400, 420) sits on
    // Delta's name, which hangs below its dot at (400, 404).
    const names = universeNames(
      view(4),
      [],
      [
        system(2, "Bravo", 100, 50),
        system(1, "Alpha", 102.5, 50),
        system(3, "Delta", 100, 101),
        system(4, "Charlie", 100, 105),
      ],
    );

    expect(ids(names)).toEqual([1, 4]);
  });

  it("drops a system name cut by the edge of the screen, but its dot still blocks names", () => {
    // At 4x Edge's dot is drawn at (14, 200), so its name would start left of the screen.
    // Overlap's name (at x = 40, 15-65 across) hangs over Edge's dot.
    const edge = system(5, "Edge", 3.5, 50);
    const overlap = system(6, "Overlap", 10, 46);

    expect(ids(universeNames(view(4), [], [edge, overlap]))).toEqual([]);
    expect(ids(universeNames(view(4), [], [overlap]))).toEqual([6]);
  });

  it("measures the names in screen pixels, so more box units per pixel means bigger boxes", () => {
    // Two units per pixel: names twice as wide in the box, so these two now overlap.
    const near = [system(1, "Alpha", 100, 50), system(2, "Bravo", 110, 50)];
    const pixels = (unit: number) => ({ ...view(4), unit });

    expect(ids(universeNames(pixels(1), [], near))).toEqual([1, 2]);
    expect(ids(universeNames(pixels(2), [], near))).toEqual([1]);
  });
});
