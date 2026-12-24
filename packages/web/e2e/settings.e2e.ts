import { expect, mockEventStream, test } from "./support/browser.fixture";
import { openSearch } from "./support/system-search";
import { logOut } from "./support/log-out";

test("opening and reopening settings uses the map's signed-in session", async ({ page }) => {
  let canCheckSession = true;
  await page.route("**/api/v1/sessions/current", (route) =>
    route.request().method() === "GET" && !canCheckSession
      ? route.fulfill({ status: 503 })
      : route.continue(),
  );

  // Real local HTTP and cookies, with the fixture's fake EVE SSO.
  await page.goto("/");
  const banner = page.getByRole("banner");
  await expect(banner).toContainText("Test Pilot");
  // Settings remains available using the signed-in map even while a fresh session check fails.
  canCheckSession = false;
  const settings = banner.getByRole("link", { name: "Settings" });
  const dialog = page.getByRole("dialog", { name: "Settings" });

  for (let opening = 0; opening < 2; opening += 1) {
    await settings.click();
    await expect(dialog.getByLabel("Add an intel channel")).toBeVisible();
    await dialog.getByRole("button", { name: "Close settings" }).click();
    await expect(dialog).toBeHidden();
  }

  await logOut(page);
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toBeFocused();
  await expect(settings).toHaveCount(0);
});

test("settings open at once while the server is asked again", async ({ page }) => {
  await page.goto("/");
  const banner = page.getByRole("banner");
  await expect(banner).toContainText("Test Pilot");
  // The map has read them.
  await page.waitForLoadState("networkidle");
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/v1/characters/*/settings", async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest("**/api/v1/characters/*/settings");
  await banner.getByRole("link", { name: "Settings" }).click();
  await asked;

  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.getByLabel("Add an intel channel")).toBeVisible();
  answer();
});

test("the settings dialog edits and saves settings over the map (server mocked)", async ({
  page,
}) => {
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({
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
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );

  let saved: unknown = null;
  let stored = {
    intelChannels: ["Existing Intel"],
    watchRange: 2,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
    theme: "dark",
  };
  await page.route("**/api/v1/characters/*/settings", (route) => {
    if (route.request().method() === "PUT") {
      saved = route.request().postDataJSON();
      stored = saved as typeof stored;
      return route.fulfill({ json: stored });
    }
    return route.fulfill({ json: stored });
  });

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();

  // Zoom and select Jita so we can verify the map stays as it is behind the dialog.
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  const layer = map.locator("g").first();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByTestId("selected-ring").locator("circle")).toHaveCount(1);
  const before = await layer.getAttribute("transform");

  const link = page.getByRole("banner").getByRole("link", { name: "Settings" });
  await link.click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page).toHaveTitle("Settings – Intel Deck");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const close = dialog.getByRole("button", { name: "Close settings" });
  await expect(close).toBeFocused(); // the browser moved the focus in
  await expect(map).toBeVisible();
  await expect(dialog.getByText("Existing Intel", { exact: true })).toBeVisible();

  const channelInput = dialog.getByLabel("Add an intel channel");
  await channelInput.fill("Delve Intel");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await channelInput.fill("Querious Intel");
  await channelInput.press("Enter");
  await dialog.getByRole("button", { name: "Remove Existing Intel" }).click();

  // With a half-typed channel, a click beside the dialog leaves it open.
  await channelInput.fill("Half");
  await page.mouse.click(20, 360);
  await expect(dialog).toBeVisible();
  await channelInput.fill("");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-page.png");

  await dialog.getByRole("button", { name: "Reports" }).click();
  await dialog.getByLabel("Watch range").selectOption("5");
  await dialog.getByLabel("Report duration").selectOption("30");
  await dialog.getByRole("button", { name: "Alerts" }).click();
  await expect(dialog.getByLabel("Alert distance")).toHaveValue("5");
  await expect(dialog.getByLabel("Play alert sounds")).toBeChecked();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-alerts.png");
  await dialog.getByRole("button", { name: "General" }).click();
  await expect(dialog.getByLabel("Language")).toHaveValue("en");
  await expect(dialog.getByText(/Sync from ESI/i)).toHaveCount(0);
  await page.mouse.move(0, 0);
  await expect(dialog).toHaveScreenshot("settings-general.png");
  await dialog.getByRole("button", { name: "Reports" }).click();

  await expect(dialog.getByText("Saved.", { exact: true })).toBeVisible();
  expect(saved).toEqual({
    intelChannels: ["Delve Intel", "Querious Intel"],
    watchRange: 5,
    locale: "en",
    reportMinutes: 30,
    alertJumps: 5,
    alertSound: true,
    theme: "dark",
  });
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-reports.png");

  // In a narrow window the categories are a row above the content.
  await page.setViewportSize({ width: 420, height: 640 });
  await dialog.getByRole("button", { name: "Intel" }).click();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Only the content between the header and the footer scrolls.
  await dialog.getByRole("button", { name: "Add", exact: true }).scrollIntoViewIfNeeded();
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText("Saved.", { exact: true })).toBeInViewport({ ratio: 1 });
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-narrow.png");
  // What is wrong with a channel is in sight too, though it appears below the input.
  await channelInput.fill("Delve Intel");
  await channelInput.press("Enter");
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await expect(channelInput).toBeFocused();
  await channelInput.fill("");
  await page.setViewportSize({ width: 1280, height: 720 });

  // Each way of closing goes back to the map as it was, with the focus on the link again.
  const closed = async () => {
    await expect(dialog).toBeHidden();
    await expect(page).toHaveTitle("Intel Deck");
    await expect(page).toHaveURL(
      (url) => url.pathname === "/" && (url.hash === "" || url.hash === "#/"),
    );
    await expect(link).toBeFocused();
  };
  // A press on the backdrop released inside the dialog does not close it.
  await page.mouse.move(20, 360);
  await page.mouse.down();
  await page.mouse.move(640, 360);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.mouse.click(20, 360); // nothing half-typed, so the backdrop closes it
  await closed();
  await link.click();
  await close.click();
  await closed();
  await link.click();
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await closed();
  await link.click();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await closed();

  // Closing went back in the history: going back once more does not open it again.
  await page.goForward();
  await expect(dialog).toBeVisible();
  await close.click();
  await closed();

  await expect(layer).toHaveAttribute("transform", before ?? "");
  await expect(map.getByTestId("selected-ring").locator("circle")).toHaveCount(1);
  // The saved duration holds on the map at once, without a reload.
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText("30 min");

  // A reload opens the dialog again, and closing it stays on the site.
  await link.click();
  await page.reload();
  await expect(dialog).toBeVisible();
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/" && (url.hash === "" || url.hash === "#/"),
  );

  // Opened by its address, moved to the map by hand, back to the settings: there is no map to
  // go back to from there, so closing must not leave the site.
  await page.goto("about:blank");
  await page.goto("/#/settings");
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/";
  });
  await expect(dialog).toBeHidden();
  await page.goBack();
  await expect(dialog).toBeVisible();
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/$/);
});

test("opening #/settings while logged out shows the login screen", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/#/settings");
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
});

test("the map syncs Ansiblex once only when due and keeps saved links on ESI failure", async ({
  page,
}) => {
  const layer = page.locator('[data-map-layer="ansiblex"]');
  let bridges = [{ from: 30000142, to: 30000144, kind: "jumpBridge" }];
  let syncDue = false;
  let syncs = 0;
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges, syncDue } }),
  );
  const syncPath = "**/api/v1/characters/*/jump-bridges/sync";
  await page.route(syncPath, async (route) => {
    expect(route.request().method()).toBe("POST");
    syncs += 1;
    if (syncs === 2) {
      return route.fulfill({
        status: 503,
        json: { error: { code: "unavailable", message: "Synthetic failure" } },
      });
    }
    await pending;
    bridges = syncs === 1 ? [{ from: 30000142, to: 30000145, kind: "jumpBridge" }] : [];
    return route.fulfill({ json: { bridges } });
  });

  await page.goto("/");
  await expect(layer).toHaveAttribute("d", /^M/);
  const initial = await layer.getAttribute("d");
  await page.waitForLoadState("networkidle");
  expect(syncs).toBe(0);

  syncDue = true;
  await page.reload();
  await expect(layer).toHaveAttribute("d", initial ?? "");
  await expect.poll(() => syncs).toBe(1);
  release();
  await expect.poll(() => layer.getAttribute("d")).not.toBe(initial);
  await expect(layer).toHaveAttribute("d", /^M/);
  const synced = await layer.getAttribute("d");

  await page.getByRole("banner").getByRole("link", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "General" }).click();
  await expect(dialog.getByRole("region", { name: "Ansiblex jump bridges" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close settings" }).click();
  await expect(dialog).toBeHidden();
  expect(syncs).toBe(1);

  const failure = page.waitForResponse(syncPath);
  await page.reload();
  expect((await failure).status()).toBe(503);
  await expect(layer).toHaveAttribute("d", /^M/);
  expect(await layer.getAttribute("d")).toBe(synced);

  const empty = page.waitForResponse(syncPath);
  await page.reload();
  expect((await empty).status()).toBe(200);
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
  await expect(layer).toHaveCount(0);
  expect(syncs).toBe(3);
});

test("a saved setting invalidates another tab without periodic reads", async ({
  page,
  context,
}) => {
  // Without locks, as on a plain http address, both tabs stay active.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "locks", { value: undefined });
  });
  const settingsPath = "**/api/v1/characters/*/settings";
  await page.goto("/");
  await expect(page.getByRole("banner")).toContainText("Test Pilot");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.getByLabel("Add an intel channel")).toBeVisible();

  const other = await context.newPage();
  await other.route(/^https:\/\//, (route) => route.abort());
  await other.clock.install();
  let reads = 0;
  await other.route(settingsPath, (route) => {
    if (route.request().method() === "GET") reads += 1;
    return route.continue();
  });
  const initial = other.waitForResponse(
    (response) => response.url().endsWith("/settings") && response.request().method() === "GET",
  );
  await other.goto("/");
  await initial;
  await expect(other.getByRole("banner")).toContainText("Test Pilot");
  const baseline = reads;
  await other.clock.fastForward(61_000);
  expect(reads).toBe(baseline);

  const input = dialog.getByLabel("Add an intel channel");
  const add = async () => {
    await input.fill("Broadcast Test Intel");
    await input.press("Enter");
  };
  const rejectSave = (route: import("@playwright/test").Route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 503 }) : route.fallback();
  await page.route(settingsPath, rejectSave);
  await add();
  await expect(dialog.getByRole("alert")).toBeVisible();
  // What was not saved does not stay.
  await expect(dialog.getByText("Broadcast Test Intel")).toHaveCount(0);
  expect(reads).toBe(baseline);
  await page.unroute(settingsPath, rejectSave);

  const refreshed = other.waitForResponse(
    (response) => response.url().endsWith("/settings") && response.request().method() === "GET",
  );
  await add();
  await expect(dialog.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await (await refreshed).json()).toMatchObject({
    intelChannels: expect.arrayContaining(["Broadcast Test Intel"]),
  });
  expect(reads).toBe(baseline + 1);
  await other.close();
  const restored = page.waitForResponse(
    (response) => response.url().endsWith("/settings") && response.request().method() === "PUT",
  );
  await dialog.getByRole("button", { name: "Remove Broadcast Test Intel" }).click();
  expect((await restored).ok()).toBe(true);
});
