import { describe, expect, it } from "vitest";
import { panToKeep } from "./keep-in-view.service";

// One box unit a pixel; a 1000 wide map that goes from 1000 to 600 high around the same middle.
const tall = { unit: 1, area: { left: 0, top: 0, width: 1000, height: 1000 } };
const low = { unit: 1, area: { left: 0, top: 200, width: 1000, height: 600 } };

describe("panToKeep", () => {
  it("leaves the map when the point is still well in sight", () => {
    expect(panToKeep({ x: 500, y: 500 }, tall, low)).toEqual({ x: 0, y: 0 });
  });

  it("moves just enough to bring a point cut off at the top or bottom back inside", () => {
    expect(panToKeep({ x: 500, y: 100 }, tall, low)).toEqual({ x: 0, y: 124 });
    expect(panToKeep({ x: 500, y: 950 }, tall, low)).toEqual({ x: 0, y: -174 });
  });

  it("does not move a point near an edge that stays where it was", () => {
    expect(panToKeep({ x: 5, y: 500 }, tall, low)).toEqual({ x: 0, y: 0 });
  });

  it("does not bring back a point that was out of sight", () => {
    expect(panToKeep({ x: 1200, y: 100 }, tall, low)).toEqual({ x: 0, y: 0 });
  });

  it("counts the margin in screen pixels", () => {
    const small = { unit: 2, area: { left: 0, top: 0, width: 1000, height: 600 } };

    expect(panToKeep({ x: 500, y: 700 }, tall, small)).toEqual({ x: 0, y: -148 });
  });
});
