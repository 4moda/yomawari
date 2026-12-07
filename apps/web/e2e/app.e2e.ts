import { expect, test } from "@playwright/test";

test("the app page loads and the server answers through the /api proxy", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "yomawari" })).toBeVisible();

  const health = await page.request.get("/api/health");
  expect(await health.json()).toEqual({ status: "ok" });

  // Nothing on the page depends on the time yet. Mask such parts here when they appear.
  await expect(page).toHaveScreenshot("app-page.png", { fullPage: true });
});

test("searching for Jita and picking it loads its neighbourhood", async ({ page }) => {
  await page.goto("/");

  await page.getByLabel("Find a system").fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();

  // The committed star map is static, so the neighbourhood (and the screenshot) is stable.
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("Jita 0.9");
  await expect(page.getByText(/^\d+ systems in a 3-jump range$/)).toBeVisible();
  await expect(page).toHaveScreenshot("map-jita.png", { fullPage: true });
});

test("the map zooms with the buttons and the wheel, and a drag is not a click", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Find a system").fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("Jita 0.9");

  const jita = page.getByRole("img", { name: "Jita" });
  const before = await jita.boundingBox();
  // Two presses (1.5x each), then one wheel step over Jita (zooms around the pointer).
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  const dot = await jita.locator("circle").last().boundingBox();
  if (dot === null) throw new Error("the map is not drawn");
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.wheel(0, -100);
  await expect(page).toHaveScreenshot("map-jita-zoomed.png", { fullPage: true });

  // Drag a system: the map pans with it, so the button is let go over the same system, yet the
  // drag is not a click and the centre stays Jita.
  const perimeter = page.getByRole("button", { name: "Perimeter" }).locator("circle");
  const from = await perimeter.boundingBox();
  if (before === null || from === null) throw new Error("the map is not drawn");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 40, from.y + from.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  expect(await perimeter.boundingBox()).not.toEqual(from);
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("Jita 0.9");

  await page.getByRole("button", { name: "Reset zoom" }).click();
  expect(await jita.boundingBox()).toEqual(before);
});
