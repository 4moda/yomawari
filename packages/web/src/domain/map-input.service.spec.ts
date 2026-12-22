import { describe, expect, it } from "vitest";
import {
  centreTransform,
  clampZoom,
  CLOSE_ZOOM,
  crossedUnfollowDrag,
  FIRST_ZOOM,
  firstTransform,
  followZoom,
  frameBounds,
  glideOrigin,
  refitTransform,
  UNFOLLOW_DRAG,
  wheelDelta,
  wheelNotches,
  wheelSteps,
  ZOOM_STEP,
  zoomAround,
} from "./map-input.service";
import { MAX_ZOOM, SYSTEM_NAMES_FROM } from "./universe-names.service";

describe("wheel input math", () => {
  it("converts pixel, line, and page wheel deltas to notches", () => {
    expect(wheelNotches({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBe(1);
    expect(wheelNotches({ deltaY: -3, deltaMode: 1, ctrlKey: false })).toBe(1);
    expect(wheelNotches({ deltaY: 1, deltaMode: 2, ctrlKey: false })).toBe(-1);
  });

  it("rounds scaled mouse-wheel notches to whole steps and ignores pinches or tiny steps", () => {
    expect(wheelSteps({ deltaY: -125, deltaMode: 0, ctrlKey: false })).toBe(1);
    expect(wheelSteps({ deltaY: -111, deltaMode: 0, ctrlKey: false })).toBe(1);
    expect(wheelSteps({ deltaY: 200, deltaMode: 0, ctrlKey: false })).toBe(-2);
    expect(wheelSteps({ deltaY: -40, deltaMode: 0, ctrlKey: false })).toBe(0);
    expect(wheelSteps({ deltaY: -100, deltaMode: 0, ctrlKey: true })).toBe(0);
  });

  it("uses ZOOM_STEP per notch and keeps d3-zoom defaults for pinches and trackpads", () => {
    expect(wheelDelta({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeCloseTo(
      Math.log2(ZOOM_STEP),
      10,
    );
    expect(wheelDelta({ deltaY: 200, deltaMode: 0, ctrlKey: false })).toBeCloseTo(
      -2 * Math.log2(ZOOM_STEP),
      10,
    );
    expect(wheelDelta({ deltaY: -10, deltaMode: 0, ctrlKey: false })).toBeCloseTo(0.02, 10);
    expect(wheelDelta({ deltaY: -10, deltaMode: 0, ctrlKey: true })).toBeCloseTo(0.2, 10);
    expect(wheelDelta({ deltaY: -1, deltaMode: 1, ctrlKey: false })).toBeCloseTo(0.05, 10);
    expect(wheelDelta({ deltaY: -0.25, deltaMode: 2, ctrlKey: false })).toBeCloseTo(0.25, 10);
  });
});

describe("zoom and viewport math", () => {
  const box = { width: 1000, height: 1000 };

  it("clamps zoom scales to min and max bounds", () => {
    expect(clampZoom(0.2, 0.5, MAX_ZOOM)).toBe(0.5);
    expect(clampZoom(12, 1, MAX_ZOOM)).toBe(12);
    expect(clampZoom(100, 1, MAX_ZOOM)).toBe(MAX_ZOOM);
  });

  it("zooms around a fixed point and stops cleanly at min/max bounds", () => {
    const start = { k: 2, x: -500, y: -500 };

    const zoomedIn = zoomAround(start, ZOOM_STEP, [500, 500], [1, MAX_ZOOM]);
    expect(zoomedIn.k).toBe(3);
    expect(zoomedIn.x).toBe(-1000);
    expect(zoomedIn.y).toBe(-1000);

    const maxed = zoomAround(start, 100, [500, 500], [1, MAX_ZOOM]);
    expect(maxed).toEqual({ k: MAX_ZOOM, x: 500 - 500 * MAX_ZOOM, y: 500 - 500 * MAX_ZOOM });

    const minned = zoomAround(start, 0.1, [500, 500], [0.5, MAX_ZOOM]);
    expect(minned).toEqual({ k: 0.5, x: 250, y: 250 });

    // Point under the pointer stays mapped to the same screen coordinate.
    const cursor: [number, number] = [250, 750];
    const worldX = (cursor[0] - start.x) / start.k;
    const worldY = (cursor[1] - start.y) / start.k;
    const aroundCursor = zoomAround(start, ZOOM_STEP, cursor, [1, MAX_ZOOM]);
    expect(worldX * aroundCursor.k + aroundCursor.x).toBeCloseTo(cursor[0], 10);
    expect(worldY * aroundCursor.k + aroundCursor.y).toBeCloseTo(cursor[1], 10);
  });

  it("computes first, centred, and refitted transforms", () => {
    expect(firstTransform(box)).toEqual({
      k: FIRST_ZOOM,
      x: 1000 * ((1 - FIRST_ZOOM) / 2),
      y: 1000 * ((1 - FIRST_ZOOM) / 2),
    });
    expect(centreTransform(box, { x: 300, y: 400.5 }, CLOSE_ZOOM)).toEqual({
      k: CLOSE_ZOOM,
      x: 500 - 300 * CLOSE_ZOOM,
      y: 500 - 400.5 * CLOSE_ZOOM,
    });
    expect(refitTransform({ k: 2, x: 300, y: 400 }, box, 1, 2)).toEqual({
      k: 4,
      x: 100,
      y: 300,
    });
  });

  it("computes clamped viewport extent and scale bounds for resized screens", () => {
    expect(frameBounds(box, { width: 0, height: 500 }, 1)).toBeNull();
    expect(frameBounds(box, { width: 500, height: 0 }, 1)).toBeNull();

    // Wider than the base unit: area overhangs box, so extent clamps to [0, 1000].
    expect(frameBounds(box, { width: 800, height: 500 }, 2)).toEqual({
      area: { left: -300, top: 0, width: 1600, height: 1000 },
      extent: [
        [0, 0],
        [1000, 1000],
      ],
      scaleExtent: [1, MAX_ZOOM],
    });

    // Smaller than the unit's fit: extent matches the cropped area and min zoom allows full fit.
    expect(frameBounds(box, { width: 500, height: 500 }, 1)).toEqual({
      area: { left: 250, top: 250, width: 500, height: 500 },
      extent: [
        [250, 250],
        [750, 750],
      ],
      scaleExtent: [0.5, MAX_ZOOM],
    });
  });
});

describe("drag, inertia, and follow math", () => {
  it("detects when a drag exceeds the scaled unfollow threshold", () => {
    expect(crossedUnfollowDrag({ x: 0, y: 0 }, { x: UNFOLLOW_DRAG, y: 0 }, 1)).toBe(false);
    expect(crossedUnfollowDrag({ x: 0, y: 0 }, { x: UNFOLLOW_DRAG + 0.1, y: 0 }, 1)).toBe(true);
    // At 2 box units per screen pixel, 6 box units is only 3 screen pixels.
    expect(crossedUnfollowDrag({ x: 0, y: 0 }, { x: 6, y: 0 }, 2)).toBe(false);
    expect(crossedUnfollowDrag({ x: 0, y: 0 }, { x: 9, y: 0 }, 2)).toBe(true);
  });

  it("accumulates active zoom glides but starts from current transform while coasting", () => {
    const current = { k: 2, x: 100, y: 50 };
    const destination = { k: 3, x: -200, y: -100 };

    expect(glideOrigin(current, null)).toBe(current);
    expect(glideOrigin(current, { transform: destination, coast: false })).toBe(destination);
    expect(glideOrigin(current, { transform: destination, coast: true })).toBe(current);
  });

  it("keeps zoom when already zoomed or in system-name range, else uses CLOSE_ZOOM", () => {
    expect(followZoom(1, "fresh")).toBe(CLOSE_ZOOM);
    expect(followZoom(30, "fresh")).toBe(CLOSE_ZOOM);
    expect(followZoom(5, "zoomed")).toBe(5);
    expect(followZoom(SYSTEM_NAMES_FROM - 1, "done")).toBe(CLOSE_ZOOM);
    expect(followZoom(SYSTEM_NAMES_FROM, "done")).toBe(SYSTEM_NAMES_FROM);
    expect(followZoom(36, "done")).toBe(36);
  });
});
