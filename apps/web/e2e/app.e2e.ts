import { expect, test } from "@playwright/test";

test("the app page loads and the server answers through the /api proxy", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "yomawari" })).toBeVisible();

  // The page does not show the server status yet, so ask the server through the same proxy.
  const health = await page.request.get("/api/health");
  expect(await health.json()).toEqual({ status: "ok" });

  // Nothing on the page depends on the time yet. Mask such parts here when they appear.
  await expect(page).toHaveScreenshot("app-page.png", { fullPage: true });
});
