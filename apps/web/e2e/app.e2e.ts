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
