import { expect, test } from "./support/browser.fixture";
import { logOut } from "./support/log-out";

test("the home page stays public and the map owns login and logout", async ({ page }) => {
  await page.goto("/");
  const launch = page.getByRole("link", { name: "Launch Intel Map" }).first();
  await expect(launch).toBeVisible();
  await expect(page).toHaveScreenshot("landing.png", { fullPage: true });
  await launch.click();
  await expect(page).toHaveURL(/\/map$/);
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
  await logOut(page);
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
  await expect(banner.getByLabel(/^Characters: /)).toBeVisible();
  await expect(banner.getByRole("heading", { level: 1 })).toHaveScreenshot("map-home.png");
  await banner.getByRole("link", { name: "Intel Deck home" }).click();
  await expect(preference).toBeChecked();
  await preference.uncheck();
  await page.goto("/");
  await expect(preference).not.toBeChecked();
});

test("the home page stays dark while the map is light", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("yomawari.theme", "light");
  });
  // The settings are not read: the theme is the one remembered in the browser.
  await page.route("**/api/v1/characters/*/settings", (route) => route.fulfill({ status: 503 }));
  const html = page.locator("html");
  await page.goto("/");
  await page.getByRole("link", { name: "Launch Intel Map" }).first().waitFor();
  await expect(html).toHaveCSS("background-color", "rgb(15, 20, 25)");
  await page.goto("/map");
  await expect(html).toHaveCSS("background-color", "rgb(246, 248, 250)");
  // Known before the first paint: no dark flash.
  await expect(page.locator('script[type="module"][blocking="render"]')).toHaveCount(1);
});

test("the map uses the login ticket and renews once for a missing snapshot", async ({ page }) => {
  let sessions = 0;
  let snapshots = 0;
  page.on("request", (request) => {
    if (
      request.method() === "GET" &&
      new URL(request.url()).pathname === "/api/v1/sessions/current"
    )
      sessions++;
  });
  await page.route("**/killmails/v1/latest.json", (route) => {
    snapshots++;
    return route.fulfill({ status: 403 });
  });
  await page.goto("/map", { waitUntil: "domcontentloaded" });
  await expect.poll(() => snapshots).toBe(2);
  expect(sessions).toBe(2);
});

test("refocusing the map does not fetch settings or location before a refresh is due", async ({
  page,
}) => {
  const calls = { settings: 0, location: 0 };
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET" || !/^\/api\/v1\/characters\/\d+\//.test(path)) return;
    if (path.endsWith("/settings")) calls.settings++;
    if (path.endsWith("/location")) calls.location++;
  });
  let releaseUniverse = () => {};
  const universe = new Promise<void>((resolve) => {
    releaseUniverse = resolve;
  });
  await page.route("**/data/universe.json", async (route) => {
    await universe;
    await route.fallback();
  });
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({ json: { systemId: 30000142 } }),
  );
  await page.clock.install();
  await page.goto("/map", { waitUntil: "domcontentloaded" });
  await expect.poll(() => calls).toEqual({ settings: 1, location: 1 });

  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      window.dispatchEvent(new Event("blur"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await page.clock.runFor(1_100);
  }
  expect(calls).toEqual({ settings: 1, location: 1 });

  // Loading the map data cannot restart ESI when there is no Local log folder.
  releaseUniverse();
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
  await page.clock.runFor(2_000);
  expect(calls).toEqual({ settings: 1, location: 1 });
  await page.getByRole("button", { name: "Refresh location" }).click();
  await expect.poll(() => calls).toEqual({ settings: 1, location: 2 });
});

test.describe("usage statistics", () => {
  test.use({ analytics: "asks" });

  test("nothing goes to Google before the visitor allows it, nor after stopping it", async ({
    page,
  }) => {
    const google: string[] = [];
    await page.route(/google(tagmanager|-analytics)\.com/, (route) => {
      google.push(route.request().url());
      return route.fulfill({
        contentType: "text/javascript",
        body: 'document.cookie = "_ga=1; Path=/"',
      });
    });
    const settings: (string | undefined)[] = [];
    page.on("request", async (request) => {
      if (request.url().endsWith("/api/v1/sessions/current"))
        settings.push((await request.allHeaders())["cookie"]);
    });
    const question = page.getByRole("region", { name: "Cookies" });

    await page.goto("/");
    await expect(question).toBeVisible();
    await expect(page).toHaveScreenshot("analytics-notice.png");
    // Asked for the ad, without the cookies of the login.
    await expect.poll(() => settings).toEqual([undefined]);
    await page.getByRole("link", { name: "Launch Intel Map" }).first().click();
    await expect(page).toHaveURL("/map");
    await expect(page.locator("h1")).toBeVisible();
    expect(google).toEqual([]);

    settings.length = 0;
    await page.goto("/");
    await question.getByRole("button", { name: "Accept all" }).click();
    await expect(question).toBeHidden();
    await expect.poll(() => google.length).toBe(1);
    expect(google[0]).toMatch(/gtag\/js\?id=G-TEST$/);
    // The same answer of the server also brings the ID.
    expect(settings).toEqual([undefined]);
    await expect.poll(() => page.evaluate(() => document.cookie)).toContain("_ga=1");

    // The answer is kept; refusing afterwards deletes the cookie and loads nothing any more.
    await page.evaluate(() => {
      localStorage.setItem("yomawari.analytics", "refused");
    });
    await page.reload();
    await expect(page.getByRole("link", { name: "Launch Intel Map" }).first()).toBeVisible();
    await expect(question).toBeHidden();
    expect(await page.evaluate(() => document.cookie)).not.toContain("_ga");
    expect(google).toHaveLength(1);
  });

  test("the map takes the setting from the session it reads anyway", async ({ page }) => {
    const google: string[] = [];
    await page.route(/google(tagmanager|-analytics)\.com/, (route) => {
      google.push(route.request().url());
      return route.fulfill({ contentType: "text/javascript", body: "" });
    });
    await page.addInitScript(() => {
      localStorage.setItem("yomawari.analytics", "allowed");
    });
    let sessions = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/sessions/current")) sessions++;
    });
    await page.goto("/map");
    await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
    await expect.poll(() => google).toHaveLength(1);
    expect(sessions).toBe(1);
  });

  test("the login page asks too, and the settings can change the answer", async ({ page }) => {
    await page.goto("/map");
    await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
    // Never over the map.
    const question = page.getByRole("region", { name: "Cookies" });
    await expect(question).toBeHidden();
    await page.goto("/map#/settings");
    const settings = page.getByRole("dialog");
    await settings.getByRole("button", { name: "General" }).click();
    const statistics = settings.getByRole("checkbox", {
      name: "Usage statistics and personalized ads",
    });
    await expect(statistics).not.toBeChecked();
    await expect(settings).toHaveScreenshot("analytics-setting.png");
    await page.keyboard.press("Escape");
    await logOut(page);
    await expect(question).toBeVisible();
    await expect(page).toHaveScreenshot("analytics-login.png");
    await question.getByRole("button", { name: "No, thanks" }).click();
    await expect(question).toBeHidden();
  });
});

test.describe("the ad of the home page", () => {
  // Not a real ad: a grey box shows the place, at a height that Google often picks.
  const script = `
    document.querySelector("ins.adsbygoogle").style.cssText = "background: #888; height: 280px";
    window.googlefc.showRevocationMessage = () => { window.askedAgain = true };
    for (const { CONSENT_API_READY } of window.googlefc.callbackQueue) CONSENT_API_READY();
    window.googlefc.callbackQueue = { push: ({ CONSENT_API_READY }) => CONSENT_API_READY() };
  `;
  let ads: string[];
  test.beforeEach(async ({ page }) => {
    ads = [];
    await page.route(/googlesyndication\.com/, (route) => {
      ads.push(route.request().url());
      return route.fulfill({ contentType: "text/javascript", body: script });
    });
    await page.route("**/api/v1/sessions/current", async (route) => {
      const response = await route.fetch();
      const settings = (await response.json()) as object;
      await route.fulfill({ response, json: { ...settings, adUnit: "ca-pub-1/2" } });
    });
  });

  for (const [name, width] of [
    ["ad", 1280],
    ["ad-mobile", 390],
  ] as const) {
    test(`has one place and a way back to Google's question (${name})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      const place = page.locator("ins.adsbygoogle");
      await expect(place).toHaveCSS("background-color", "rgb(136, 136, 136)");
      expect(ads).toEqual([expect.stringMatching(/adsbygoogle\.js\?client=ca-pub-1$/)]);
      const options = page.getByRole("button", { name: "Ad privacy settings" });
      await expect(options).toBeVisible();
      await expect(page).toHaveScreenshot(`landing-${name}.png`, { fullPage: true });
      await options.click();
      expect(await page.evaluate(() => Reflect.get(window, "askedAgain") as unknown)).toBe(true);
      // Google had no ad to show: only the way back stays.
      await place.evaluate((element) => {
        element.setAttribute("data-ad-status", "unfilled");
      });
      await expect(place).toBeHidden();
      await expect(options).toBeVisible();
    });
  }

  test("is not on the map, where the visitor is logged in", async ({ page }) => {
    await page.goto("/map");
    await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
    expect(ads).toEqual([]);
  });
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
