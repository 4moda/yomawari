import { expect, test } from "./support/browser.fixture";
import { expectSameScale, onScreen } from "./support/map-geometry";

test("the separator between the map and the panel resizes them by dragging and by keys", async ({
  page,
}) => {
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  const panel = page.getByRole("complementary", { name: "Information" });
  const separator = page.getByRole("separator", { name: "Resize the information panel" });
  await expect(separator).toHaveAttribute("aria-orientation", "vertical");
  await expect(separator).toHaveAttribute("aria-valuenow", /\d/);
  await expect(separator).toHaveAttribute("aria-valuemin", /\d/);
  await expect(separator).toHaveAttribute("aria-valuemax", /\d/);
  // The pane's width: the panel inside it, plus its 8px inset from the window's edge.
  const width = async () => Math.round((await panel.boundingBox())?.width ?? 0) + 8;
  const mapWidth = async () => Math.round((await map.boundingBox())?.width ?? 0);
  expect(await width()).toBe(420);

  // Drag 200 px to the left: the panel grows by that much, and the map gives it up.
  const atFirst = await onScreen(map);
  const mapBefore = await mapWidth();
  const box = await separator.boundingBox();
  if (box === null) throw new Error("the separator is not drawn");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 200, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(width).toBeGreaterThan(610);
  expect(await width()).toBeLessThan(630);
  expect(await mapWidth()).toBeLessThan(mapBefore - 190);
  // The map is cropped around its middle, not drawn smaller.
  await expectSameScale(map, atFirst);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("split-view-wide-panel.png", { fullPage: true });

  // The width is remembered over a reload.
  const dragged = await width();
  await page.reload();
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await expect.poll(width).toBe(dragged);

  // Keys: the arrows move the separator, Home and End go to the limits.
  await separator.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(width).toBeLessThan(dragged);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(width).toBe(dragged);
  await page.keyboard.press("End"); // the separator to the far right: the panel's smallest width
  await expect.poll(width).toBe(300);
  await page.keyboard.press("Home"); // to the far left: the map's smallest width
  await expect.poll(mapWidth).toBe(420);

  // A smaller window keeps the scale too.
  const beforeWindow = await onScreen(map);
  await page.setViewportSize({ width: 900, height: 600 });
  await expectSameScale(map, beforeWindow);

  // A smaller window takes the room from the panel, never below the map's smallest width.
  await page.setViewportSize({ width: 900, height: 720 });
  await expect.poll(mapWidth).toBeGreaterThanOrEqual(420);
  await expect.poll(width).toBeGreaterThanOrEqual(300);
  expect((await width()) + (await mapWidth())).toBeLessThan(900);

  // Below 800 px the panel goes under the map.
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(separator).toHaveAttribute("aria-orientation", "horizontal");
  const mapBox = await map.boundingBox();
  const panelBox = await panel.boundingBox();
  if (mapBox === null || panelBox === null) throw new Error("a pane is not drawn");
  expect(panelBox.y).toBeGreaterThan(mapBox.y + mapBox.height - 1);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("split-view-narrow.png", { fullPage: true });
});
