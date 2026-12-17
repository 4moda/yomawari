import { expect, type Locator } from "@playwright/test";

/** Where the map is on the screen: screen pixels per unit of the map, and what is in its middle. */
export function onScreen(map: Locator) {
  return map.evaluate(async (svg: SVGSVGElement) => {
    // Two frames: the map has then taken a new size in (its ResizeObserver runs after layout).
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const matrix = svg.querySelector("g")?.getScreenCTM();
    if (!matrix) throw new Error("the map is not drawn");
    const { x, y, width, height } = svg.getBoundingClientRect();
    const middle = new DOMPoint(x + width / 2, y + height / 2).matrixTransform(matrix.inverse());
    return { scale: matrix.a, x: middle.x, y: middle.y };
  });
}

/** A resize neither zooms the map nor moves what is in its middle (to half a screen pixel). */
export async function expectSameScale(map: Locator, before: Awaited<ReturnType<typeof onScreen>>) {
  await expect
    .poll(async () => {
      const now = await onScreen(map);
      const moved = Math.hypot(now.x - before.x, now.y - before.y) * before.scale;
      return Math.abs(now.scale / before.scale - 1) < 0.001 && moved < 0.5;
    })
    .toBe(true);
}
