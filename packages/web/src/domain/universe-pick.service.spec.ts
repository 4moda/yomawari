import { describe, expect, it } from "vitest";
import type { MapView } from "./universe-names.service";
import { dotSize, nearestSystem, pickRadius } from "./universe-pick.service";

const systems = [
  { id: 1, x: 100, y: 100 },
  { id: 2, x: 120, y: 100 },
  { id: 3, x: 500, y: 500 },
];

/** A 1000 x 1000 box, `unit` box units a screen pixel, the whole box on the screen. */
function view(k: number, x = 0, y = 0, unit = 1): MapView {
  return { k, x, y, unit, area: { left: 0, top: 0, width: 1000, height: 1000 } };
}

const id = (system: { id: number } | null) => system?.id ?? null;

describe("dotSize and pickRadius", () => {
  it("draws 2 px dots far out, 4 px from about 3x, and up to 10 px at 54x", () => {
    expect([1, 2, 3.2, 12, 24, 36, 54].map(dotSize)).toEqual([2, 2.5, 4, 4, 7, 7, 10]);
  });

  it("picks within the dot's radius and 10 px more", () => {
    expect([1, 12, 54].map(pickRadius)).toEqual([11, 12, 15]);
  });
});

describe("nearestSystem", () => {
  it("picks the nearest dot within the radius, and nothing farther", () => {
    expect(id(nearestSystem(view(1), systems, { x: 108, y: 100 }))).toBe(1);
    expect(id(nearestSystem(view(1), systems, { x: 112, y: 100 }))).toBe(2);
    expect(id(nearestSystem(view(1), systems, { x: 500, y: 511 }))).toBe(3);
    expect(nearestSystem(view(1), systems, { x: 500, y: 512 })).toBeNull();
    expect(nearestSystem(view(1), [], { x: 0, y: 0 })).toBeNull();
  });

  it("widens the radius with the dots at a deep zoom", () => {
    // At 54x, system 3 is drawn at (27000, 27000); moved so it is at (500, 500) on the screen.
    const deep = view(54, 500 - 27000, 500 - 27000);
    expect(id(nearestSystem(deep, systems, { x: 500, y: 515 }))).toBe(3);
    expect(nearestSystem(deep, systems, { x: 500, y: 516 })).toBeNull();
    expect(nearestSystem(view(1), [], { x: 0, y: 0 })).toBeNull();
  });

  it("measures the radius in screen pixels under the zoom and the box's scale", () => {
    // At 4x, translated by (-300, -300): system 1 is drawn at (100, 100) in box units.
    expect(id(nearestSystem(view(4, -300, -300), systems, { x: 110, y: 100 }))).toBe(1);
    // System 2 is drawn at (180, 100), 80 px away: the zoom spreads the dots apart.
    expect(id(nearestSystem(view(4, -300, -300), systems, { x: 190, y: 100 }))).toBe(2);
    expect(nearestSystem(view(4, -300, -300), systems, { x: 140, y: 100 })).toBeNull();
    // 2 box units a pixel: system 3 is at (250, 250) px, and 20 box units is 10 px.
    expect(id(nearestSystem(view(1, 0, 0, 2), systems, { x: 260, y: 250 }))).toBe(3);
    expect(nearestSystem(view(1, 0, 0, 2), systems, { x: 263, y: 250 })).toBeNull();
  });

  it("counts the part of the screen beside the box", () => {
    // A wide screen shows 500 box units more on the left: the box's left edge is 250 px in.
    const wide: MapView = {
      ...view(1, 0, 0, 2),
      area: { left: -500, top: 0, width: 2000, height: 1000 },
    };
    expect(id(nearestSystem(wide, systems, { x: 300, y: 50 }))).toBe(1);

    // A tall screen shows 500 box units more above: the box's top edge is 250 px down.
    const tall: MapView = {
      ...view(1, 0, 0, 2),
      area: { left: 0, top: -500, width: 1000, height: 2000 },
    };
    expect(id(nearestSystem(tall, systems, { x: 50, y: 300 }))).toBe(1);
    expect(nearestSystem(tall, systems, { x: 50, y: 50 })).toBeNull();
  });
});
