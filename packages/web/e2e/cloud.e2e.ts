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

test.describe("static search and sharing metadata", () => {
  test.use({ javaScriptEnabled: false });

  test("only the introduction is indexable, even without JavaScript", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Intel Deck.*EVE Online Intel Map/);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://intel.evetool.space/",
    );
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      /intel reports/,
    );
    const image = page.locator('meta[property="og:image"]');
    await expect(image).toHaveAttribute("content", /^https:\/\/intel\.evetool\.space\/assets\//);
    const path = new URL((await image.getAttribute("content")) ?? "").pathname;
    expect((await page.request.get(path)).headers()["content-type"]).toContain("image/png");
    await expect(page.getByRole("link", { name: "GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/4moda/yomawari",
    );
    await expect(page.getByText("How do I get started?")).toBeVisible();
    await page.getByRole("link", { name: "Launch Intel Map" }).first().click();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    await expect(page.locator("#root")).toBeEmpty();
  });
});
