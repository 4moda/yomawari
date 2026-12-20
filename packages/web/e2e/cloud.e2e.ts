import { expect, test } from "./support/browser.fixture";

test("the home page stays public and the map owns login and logout", async ({ page }) => {
  await page.goto("/");
  const launch = page.getByRole("link", { name: "Launch Intel Map" });
  await expect(launch).toBeVisible();
  await expect(page).toHaveScreenshot("landing.png", { fullPage: true });
  await launch.click();
  await expect(page).toHaveURL(/\/map$/);
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
  await page.getByRole("button", { name: "Log out" }).click();
  const login = page.getByRole("link", { name: "Log in with EVE Online" });
  await expect(login).toBeFocused();
  await page.goto("/");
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
