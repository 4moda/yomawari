import { expect, test } from "./support/browser.fixture";

test("the home page stays public and the map owns login and logout", async ({ page }) => {
  await page.goto("/");
  const launch = page.getByRole("link", { name: "Launch Intel Map" }).first();
  await expect(launch).toBeVisible();
  await expect(page).toHaveScreenshot("landing.png", { fullPage: true });
  await launch.click();
  await expect(page).toHaveURL(/\/map$/);
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
  await page.getByRole("button", { name: "Log out" }).click();
  const login = page.getByRole("link", { name: "Log in with EVE Online" });
  await expect(login).toBeFocused();
  await page.getByRole("link", { name: "Intel Deck home" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page).toHaveScreenshot("landing-mobile.png", { fullPage: true });
  await page.getByRole("link", { name: "FAQ" }).click();
  await page.getByText("Does Intel Deck upload my chat logs?").click();
  await expect(page.getByText(/Chat messages stay/)).toBeVisible();
  await launch.click();
  await login.click();
  await expect(page).toHaveURL(/\/map$/);
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
});

test("auto-open is opt-in and the map header always offers a way back", async ({ page }) => {
  await page.goto("/");
  const preference = page.getByRole("checkbox", { name: /Open Intel Map automatically/ });
  await expect(preference).not.toBeChecked();
  await preference.check();
  await page.reload();
  await expect(page).toHaveURL(/\/map$/);
  const banner = page.getByRole("banner");
  await expect(banner.getByRole("button", { name: "Log out" })).toBeVisible();
  await expect(banner.getByRole("heading", { level: 1 })).toHaveScreenshot("map-home.png");
  await banner.getByRole("link", { name: "Intel Deck home" }).click();
  await expect(preference).toBeChecked();
  await preference.uncheck();
  await page.goto("/");
  await expect(preference).not.toBeChecked();
});
