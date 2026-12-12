import { describe, expect, it } from "vitest";
import { placeCard } from "./hover-card-placement.service";

const frame = { width: 800, height: 600 };
const card = { width: 260, height: 200 };
const at = (x: number, y: number, size = card) => placeCard({ point: { x, y }, frame }, size);

describe("placeCard", () => {
  it("grows towards the middle of the frame", () => {
    expect(at(100, 100)).toEqual({ left: 124, top: 76 });
    expect(at(700, 500)).toEqual({ left: 416, top: 324 });
  });

  it("keeps a tall card inside the frame from near mid-height", () => {
    const tall = { width: 260, height: 480 };

    expect(at(100, 300, tall)).toEqual({ left: 124, top: 112 });
    expect(at(100, 301, tall)).toEqual({ left: 124, top: 8 });
  });

  it("keeps a card inside a narrow frame, and starts a too large one at the corner", () => {
    const narrow = { point: { x: 190, y: 20 }, frame: { width: 400, height: 300 } };

    expect(placeCard(narrow, card)).toEqual({ left: 132, top: 8 });
    expect(placeCard(narrow, { width: 500, height: 400 })).toEqual({ left: 8, top: 8 });
  });

  it("counts a point outside the frame as on its edge", () => {
    expect(at(-50, 900)).toEqual({ left: 24, top: 392 });
  });
});
