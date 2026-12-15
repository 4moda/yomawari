import { expect, test } from "./support/browser.fixture";

test("the app page loads and the server answers through the /api proxy", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "yomawari" })).toBeVisible();

  const health = await page.request.get("/api/health");
  expect(await health.json()).toEqual({ status: "ok", version: "dev" });
  const universe = await page.request.get("/data/universe.json");
  expect(universe.headers()["content-type"]).toContain("application/json"); // not the HTML fallback

  // The map loads after the page: wait for it (its region names) before the screenshot.
  await expect(
    page.getByRole("img", { name: "Universe map" }).getByText("The Forge", { exact: true }),
  ).toBeVisible();
  // Nothing on the page depends on the time yet. Mask such parts here when they appear.
  await expect(page).toHaveScreenshot("app-page.png", { fullPage: true });
});

test("the header link opens the about page with the CCP notice and the licences, and back", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "About and licences" }).click();

  await expect(page).toHaveURL(/#\/about$/);
  await expect(page).toHaveTitle("About and licences – yomawari");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("About and licences");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(
    page.getByText("This project is not affiliated with CCP.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "EVE Developer License" })).toHaveAttribute(
    "href",
    "https://developers.eveonline.com/license-agreement",
  );
  await expect(page.getByText(/^Map data: SDE build \d+$/)).toBeVisible();
  await expect(page).toHaveScreenshot("about-page.png", { fullPage: true });

  // The build writes the licences of the bundled packages (Vite's build.license), React's among them.
  const licences = page.getByRole("link", { name: "third-party licences" });
  const file = await page.request.get((await licences.getAttribute("href")) ?? "");
  expect(file.headers()["content-type"]).toContain("text/plain");
  const text = await file.text();
  expect(text).toMatch(/^## react - \d+\.\d+\.\d+ \(MIT\)$/m);
  expect(text).toContain("Copyright (c) Meta Platforms, Inc. and affiliates.");

  await page.getByRole("link", { name: "Back to the map" }).click();
  await expect(page).toHaveTitle("yomawari");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("yomawari");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.getByRole("button", { name: "Search systems" })).toBeVisible();
});
