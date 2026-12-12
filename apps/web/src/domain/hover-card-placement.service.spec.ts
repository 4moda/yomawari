import { describe, expect, it } from "vitest";
import { placeCard } from "./hover-card-placement.service";

const frame = { width: 800, height: 600 };

describe("placeCard", () => {
  it("grows towards the middle of the frame", () => {
    expect(placeCard({ x: 100, y: 100 }, frame)).toEqual({ left: 124, top: 76 });
    expect(placeCard({ x: 700, y: 500 }, frame)).toEqual({ right: 124, bottom: 76 });
  });

  it("keeps a point outside the frame at its edge", () => {
    expect(placeCard({ x: -50, y: 900 }, frame)).toEqual({ left: 24, bottom: 8 });
  });
});
