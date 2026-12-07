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

  it("names regions zoomed out, larger regions first, and hides region names that overlap", () => {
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

  it("measures the names in screen pixels, so more box units per pixel means bigger boxes", () => {
    // Two units per pixel: names twice as wide in the box, so these two now overlap.
    const near = [region(1, "Alpha", 400, 1), region(2, "Bravo", 460, 1)];
    const pixels = (unit: number) => ({ ...view(1), unit });

    expect(ids(universeNames(pixels(1), near, []))).toEqual([1, 2]);
    expect(ids(universeNames(pixels(2), near, []))).toEqual([1]);
  });

  const system = (id: number, name: string, x: number, y: number) => ({ id, name, x, y });
  const systems = [system(10, "Jita", 10, 10), system(11, "Maurasi", 10.5, 10)];
  const near = { ...region(1, "The Forge", 50, 1), y: 50 };

  it("keeps the region names at 4x and 8x, with no system names below about 10.7x", () => {
    // 7.59x is five presses of a zoom button (1.5x) from 1x, the last one below the threshold.
    for (const k of [4, 8, 1.5 ** 5, 10.6]) {
      const names = universeNames(view(k), [near], systems);

      expect(names.kind).toBe("region");
      expect(ids(names)).toEqual([1]);
    }
  });

  it("names every system in view at 16x, even where names overlap, and no regions", () => {
    // At 16x a point p is drawn at 16p: Jita and Maurasi 8 px apart, Amarr off the screen.
    const names = universeNames(view(16), [near], [...systems, system(12, "Amarr", 100, 100)]);

    expect(names).toEqual({
      kind: "system",
      names: [
        { id: 10, name: "Jita", x: 10, y: 10 },
        { id: 11, name: "Maurasi", x: 10.5, y: 10 },
      ],
    });
  });

  it("names the systems from one press of a zoom button below 16x, and up to 54x", () => {
    // 16 / 1.5 (about 10.67x), a hair under it (rounding), six presses from 1x, and two wheel
    // notches below 16x (d3-zoom: 2 ** 0.2 a notch).
    for (const k of [SYSTEM_NAMES_FROM, 16 / 1.5 - 1e-6, 1.5 ** 6, 16 / 2 ** 0.4, 54]) {
      expect(universeNames(view(k), [near], systems).kind).toBe("system");
    }
  });
});
