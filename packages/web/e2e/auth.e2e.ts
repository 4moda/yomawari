import { expect, mockEventStream, test } from "./support/browser.fixture";
import { logOut } from "./support/log-out";

test("a logged-out visitor can read About and log in through the proxy", async ({ page }) => {
  await page.context().clearCookies();

  await page.goto("/map");
  await page.getByRole("link", { name: "About and licences" }).click();
  await expect(page.getByRole("heading", { name: "About and licences" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Universe map" })).toHaveCount(0);

  await page.goto("/");
  const login = page.getByRole("link", { name: "Log in with EVE Online" });
  await expect(login).toBeVisible();
  await page.setViewportSize({ width: 390, height: 640 });
  await expect(page).toHaveScreenshot("login-narrow.png");
  await page.setViewportSize({ width: 1280, height: 720 });
  await login.click();
  await expect(page.getByRole("banner")).toContainText("Test Pilot");
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
  await logOut(page);
  await expect(login).toBeFocused();
  await expect(page.getByRole("img", { name: "Universe map" })).toHaveCount(0);
});

test("the login screen explains when SSO is not configured", async ({ page }) => {
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({ json: { loginAvailable: false, session: null } }),
  );
  await page.goto("/");
  await expect(page.getByText("EVE SSO is not configured.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Universe map" })).toHaveCount(0);
  await expect(page).toHaveScreenshot("sso-not-configured.png");
});

test("the header shows the logged-in character and logs out (server and CCP mocked)", async ({
  page,
}) => {
  // No real login: the browser's calls are answered here. The portrait would come from CCP's
  // image server, so a plain square stands in for it (and keeps the screenshot stable).
  let session: {
    characterId: number;
    characterName: string;
    scopes: string[];
    createdAt: string;
    expiresAt: string;
  } | null = {
    characterId: 91000001,
    characterName: "Some Pilot",
    scopes: [],
    createdAt: "2026-12-08T12:00:00.000Z",
    expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  };
  await page.route("**/api/v1/sessions/current", (route) => {
    if (route.request().method() === "DELETE") {
      session = null;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({
      json: { loginAvailable: true, session, eventStream: session && mockEventStream },
    });
  });
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );

  await page.goto("/?login=failed");
  // The failed-login message shows, and the address loses the parameter.
  await expect(page.getByRole("alert")).toHaveText(/The EVE Online login did not finish/);
  await expect(page).toHaveURL(/\/$/);
  const banner = page.getByRole("banner");
  const portrait = banner.getByLabel("Characters: Some Pilot");
  await expect(portrait).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Universe map" }).getByText("The Forge", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => portrait.locator("img").evaluate((img: HTMLImageElement) => img.complete))
    .toBe(true);
  await expect(page).toHaveScreenshot("login-failed-notice.png", { fullPage: true });
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  await expect(portrait.locator("img")).toHaveAttribute(
    "src",
    "https://images.evetech.net/characters/91000001/portrait?size=32",
  );
  await expect(banner.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "#/settings",
  );
  await expect(page).toHaveScreenshot("header-logged-in.png", { fullPage: true });

  // The menu under the portrait, by the keyboard.
  await portrait.focus();
  await page.keyboard.press("Enter");
  await expect(banner.getByRole("list", { name: "Characters" })).toHaveText("Some Pilot");
  await page.keyboard.press("Tab");
  await expect(banner.getByRole("link", { name: "Add character" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(banner.getByRole("button", { name: "Log out" })).toBeFocused();
  await expect(page).toHaveScreenshot("header-account-menu.png");
  await page.keyboard.press("Escape");
  await expect(banner.getByRole("button", { name: "Log out" })).toHaveCount(0);
  await expect(portrait).toBeFocused();

  // Still one row (57 px) on a phone.
  await page.setViewportSize({ width: 360, height: 720 });
  expect((await banner.boundingBox())?.height).toBe(57);
  await page.setViewportSize({ width: 1280, height: 720 });

  await logOut(page);
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  await expect(banner.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(portrait).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toBeFocused();
  await page.mouse.move(0, 0); // off the link, which the click left hovered
  await expect(page).toHaveScreenshot("header-logged-out.png", { fullPage: true });
});

test("the map gets the login back after the server was unreachable at load (server mocked)", async ({
  page,
}) => {
  // As while the API server restarts: the proxy answers 500 with no body.
  let down = true;
  await page.route("**/api/v1/sessions/current", (route) =>
    down
      ? route.fulfill({ status: 500, body: "" })
      : route.fulfill({
          json: {
            loginAvailable: true,
            eventStream: mockEventStream,
            session: {
              characterId: 91000001,
              characterName: "Some Pilot",
              scopes: [],
              createdAt: "2026-12-08T12:00:00.000Z",
              expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
            },
          },
        }),
  );
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({ json: { systemId: 30000142 } }),
  );
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) => route.abort());

  const failed = page.waitForResponse("**/api/v1/sessions/current");
  await page.goto("/");
  await failed;
  await expect(page.getByRole("status")).toContainText("Could not check your session.");
  await expect(page.getByRole("img", { name: "Universe map" })).toHaveCount(0);

  down = false;

  // The next try is a few seconds away at most.
  await expect(page.getByRole("banner")).toContainText("Some Pilot", { timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Follow my location" })).toBeVisible();
});
