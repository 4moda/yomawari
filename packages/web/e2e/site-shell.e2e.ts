import { expect, test } from "./support/browser.fixture";

test("the app page loads the universe map", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Intel Deck");
  await expect(page.getByRole("heading", { level: 1, name: "Intel Deck" })).toBeVisible();

  const universe = await page.request.get("/data/universe.json");
  expect(universe.headers()["content-type"]).toContain("application/json"); // not the HTML fallback

  // The map loads after the page: wait for it (its region names) before the screenshot.
  await expect(
    page.getByRole("img", { name: "Universe map" }).getByText("The Forge", { exact: true }),
  ).toBeVisible();
  // Nothing on the page depends on the time yet. Mask such parts here when they appear.
  await expect(page).toHaveScreenshot("app-page.png", { fullPage: true });
});

test("the app runs only in the newest tab, and an older one works again after a reload", async ({
  page,
  context,
}) => {
  await page.goto("/map");
  await expect(page.getByRole("button", { name: "Search systems" })).toBeVisible();
  const other = await context.newPage();
  await other.route(/^https:\/\//, (route) => route.abort());
  await other.goto("/map");
  await expect(page.getByText("Reload this page to use it here")).toBeVisible();
  await expect(page.getByRole("button", { name: "Search systems" })).toHaveCount(0);
  await expect(other.getByRole("button", { name: "Search systems" })).toBeVisible();
  await page.bringToFront();
  await expect(page).toHaveScreenshot("other-tab.png", { fullPage: true });

  await page.reload();
  await expect(page.getByRole("button", { name: "Search systems" })).toBeVisible();
  await expect(other.getByText("Reload this page to use it here")).toBeVisible();
});

test("the settings open the about page with the CCP notice and the licences, and back", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "General" }).click();
  await settings.getByRole("link", { name: "About and licences" }).click();

  await expect(settings).toHaveCount(0);
  await expect(page).toHaveURL(/#\/about$/);
  await expect(page).toHaveTitle("About and licences – Intel Deck");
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
  await expect(page).toHaveTitle("Intel Deck");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Intel Deck");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.getByRole("button", { name: "Search systems" })).toBeVisible();
});

test("the favicon and responsive map heading share the Intel Deck mark", async ({ page }) => {
  await page.goto("/#/");
  const heading = page.getByRole("heading", { level: 1, name: "Intel Deck" });
  const mark = heading.locator("img");
  const favicon = page.locator('link[rel="icon"]');
  await expect(favicon).toHaveAttribute("type", "image/svg+xml");
  await expect(mark).toHaveAttribute("src", (await favicon.getAttribute("href")) ?? "");
  await expect(mark).toHaveAttribute("alt", "");
  await expect
    .poll(() => mark.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  const asset = await page.request.get((await favicon.getAttribute("href")) ?? "");
  expect(asset.ok()).toBe(true);
  expect(asset.headers()["content-type"]).toContain("image/svg+xml");
  expect(await asset.text()).toContain('viewBox="0 0 32 32"');

  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(heading).toHaveScreenshot(`intel-deck-heading-${colorScheme}.png`);
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveScreenshot("intel-deck-heading-narrow.png");
  expect(
    await heading.evaluate((element) => element.getBoundingClientRect().right),
  ).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.evaluate(() => {
    window.location.hash = "/about";
  });
  await page.getByRole("link", { name: "Back to the map" }).click();
  await expect(heading).toBeFocused();

  // At a browser-tab size the same artwork must remain recognizable.
  await mark.evaluate((img) => {
    img.style.width = "16px";
    img.style.height = "16px";
  });
  await expect(mark).toHaveScreenshot("intel-deck-mark-16.png");
});
