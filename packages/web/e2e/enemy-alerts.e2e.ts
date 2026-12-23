import { expect, mockEventStream, test } from "./support/browser.fixture";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";

test("a new enemy report nearby raises an alert, also from a hidden tab (server mocked)", async ({
  page,
}) => {
  test.setTimeout(90_000);
  // Fixed clock keeps the masked SVG report-age labels at canonical widths (Segoe UI's "4" and "7"
  // shift SVG <text> bounds by ~1px even with tabular-nums), while timers still run in real time.
  const rawNow = Math.floor(Date.now() / 1000) * 1000;
  // Stay clear of UTC midnight so appendIntelLog keeps writing to one day's log file.
  let clockNow = rawNow % 86_400_000 > 86_400_000 - 60_000 ? rawNow - 60_000 : rawNow;
  await page.clock.setFixedTime(clockNow);
  const advanceClock = async (ms: number) => {
    clockNow += ms;
    await page.clock.setFixedTime(clockNow);
  };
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
          expiresAt: new Date(clockNow + 30 * 86_400_000).toISOString(),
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
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  await page.route("**/api/v1/characters/*/settings", (route) =>
    route.fulfill({
      json: {
        intelChannels: ["North Intel"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      },
    }),
  );
  // As in a browser that plays nothing before a click, and counting the notes started.
  await page.addInitScript(() => {
    const started: number[] = [];
    class SilentContext {
      state = "suspended";
      currentTime = 0;
      destination = {};
      onstatechange: (() => void) | null = null;
      resume() {
        this.state = "running";
        this.onstatechange?.();
        return Promise.resolve();
      }
      createGain() {
        return {
          gain: { setValueAtTime: () => 0, linearRampToValueAtTime: () => 0 },
          connect: () => ({}),
        };
      }
      createOscillator() {
        const frequency = { value: 0 };
        return {
          frequency,
          connect: (node: object) => node,
          start: () => started.push(frequency.value),
          stop: () => 0,
        };
      }
    }
    Object.assign(window, { AudioContext: SilentContext, started });
  });
  const played = () => page.evaluate(() => (window as unknown as { started: number[] }).started);

  await useSyntheticLogFolder(page);
  const say = (text: string, ageSeconds = 0) =>
    appendIntelLog(page, "North Intel", [
      { text, time: new Date(clockNow - ageSeconds * 1000).toISOString() },
    ]);
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  // Following zooms in on the character, where regions are unnamed.
  await expect(map.getByText("Some Pilot", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sound off — click to enable" })).toHaveCount(0);
  await appendIntelLog(page, "Local", [
    {
      text: "Channel changed to Local : Jita",
      speaker: "EVE System",
      time: new Date(clockNow).toISOString(),
    },
  ]);
  const enable = page.getByRole("button", { name: "Sound off — click to enable" });

  // The line predates the page, so opening the folder does not alert.
  await say("Perimeter  Sabre x2", 15);
  await page.evaluate(() => {
    window.location.hash = "/settings";
  });
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByRole("dialog").getByText("1 line read", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "/";
  });
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText("Perimeter", {
    timeout: 15_000,
  });
  await expect(enable).toBeVisible();
  await expect(page.getByRole("banner")).toHaveScreenshot("header-sound-off.png", {
    mask: [page.getByRole("banner").locator("img"), page.getByTestId("location-age")],
  });
  await enable.click();
  await expect(enable).toHaveCount(0);
  const alerts = page.getByRole("region", { name: "Enemy alerts" });
  await expect(alerts.getByRole("listitem")).toHaveCount(0);

  // The tab goes behind the game: what is new is still asked for, and heard.
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await advanceClock(1_000);
  await say("New Caldari  Loki x2");
  await expect(alerts.getByRole("listitem")).toContainText("New Caldari", { timeout: 25_000 });
  await expect(alerts.getByRole("listitem")).toContainText("Loki");
  await expect.poll(played).not.toHaveLength(0);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // The character's own system: the other sound, and its card on top.
  const before = (await played()).length;
  await advanceClock(2_000);
  await say("Jita  Stratios x2");
  await expect(alerts.getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });
  await expect(alerts.getByRole("listitem").first()).toContainText("Jita");
  await expect.poll(async () => (await played()).length - before).toBe(4);
  await expect(map.locator("text", { hasText: /0:18$/ })).toBeVisible();
  await page.mouse.move(0, 0);
  // The masks are as wide as the ages, which count up: with digits of one width they stay put.
  await page.addStyleTag({ content: "* { font-variant-numeric: tabular-nums !important; }" });
  await expect(page).toHaveScreenshot("enemy-alerts.png", {
    // The ages count up.
    mask: [
      alerts.getByText(/^\d+:\d\d$/),
      page.getByRole("region", { name: "Recent reports" }),
      map.locator("text", { hasText: /\d:\d\d/ }),
      page.getByRole("banner").locator("img"),
      page.getByTestId("location-age"),
    ],
  });

  // In the feed's window too.
  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Open the feed in its own window" }).click();
  const own = await opened;
  await expect(own.getByRole("region", { name: "Enemy alerts" })).toContainText("Jita");

  // A card goes to Intel, takes the map to its system, and goes.
  await alerts.getByRole("button", { name: /Jita/ }).click();
  await expect(alerts.getByRole("listitem")).toHaveCount(1);
  await expect(page).toHaveURL(/#\/$/);
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);

  // Losing Local leaves fallback distance available, but an in-range report plays no sound.
  const beforeStop = (await played()).length;
  const off = page.getByRole("status").filter({ hasText: "Enemy alerts are off" });
  await expect(off).toHaveCount(0);
  await advanceClock(1_000);
  await appendIntelLog(page, "Local", [
    {
      text: "Channel changed to Local : Somewhere Unknown",
      speaker: "EVE System",
      time: new Date(clockNow).toISOString(),
    },
  ]);
  await expect(page.getByText("Location from ESI")).toBeVisible();
  await expect(alerts.getByRole("listitem")).toHaveCount(0);
  // The page says that the alerts stopped, with a sound of its own.
  await expect(off).toContainText("your system could not be read from the Local log", {
    timeout: 15_000,
  });
  await expect(own.getByText("Enemy alerts are off")).toBeVisible();
  await expect.poll(async () => (await played()).length).toBeGreaterThan(beforeStop);
  const beforeFallback = (await played()).length;
  await advanceClock(1_000);
  await say("Perimeter  Rook x2");
  await expect(own.getByRole("region", { name: "Recent reports" })).toContainText("Rook", {
    timeout: 15_000,
  });
  await expect(page.getByRole("list", { name: "Reports from the last 10 minutes" })).toContainText(
    "Perimeter",
  );
  await expect(alerts.getByRole("listitem")).toHaveCount(0);
  expect(await played()).toHaveLength(beforeFallback);
  // Appending a verified movement to the same Local log restores Local without replacing the file.
  await advanceClock(1_000);
  await appendIntelLog(page, "Local", [
    {
      text: "Channel changed to Local : Jita",
      speaker: "EVE System",
      time: new Date(clockNow).toISOString(),
    },
  ]);
  await expect(page.getByText("Location from ESI")).toHaveCount(0, { timeout: 25_000 });
  await expect(page.getByText("Location from Local")).toBeVisible();
  await expect(off).toHaveCount(0);
  await expect(alerts.getByRole("listitem")).toHaveCount(0);
  expect(await played()).toHaveLength(beforeFallback);
  await advanceClock(1_000);
  await say("New Caldari  Hawk x2");
  await expect(alerts.getByRole("listitem")).toContainText("Hawk", { timeout: 15_000 });
  await expect.poll(async () => (await played()).length).toBeGreaterThan(beforeFallback);
});

test("the alerts say that they stopped when the session ends behind the game (server mocked)", async ({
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
  let session = true;
  let asked = 0;
  await page.route("**/api/v1/characters/*/location", (route) => {
    asked += 1;
    return session
      ? route.fulfill({ json: { systemId: 30000142 } })
      : route.fulfill({
          status: 401,
          json: { error: { code: "unauthorized", message: "Login required" } },
        });
  });
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  await page.route("**/api/v1/characters/*/settings", (route) =>
    route.fulfill({
      json: {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      },
    }),
  );
  // As where the page may play at once, counting the notes started.
  await page.addInitScript(() => {
    const started: number[] = [];
    class CountingContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = () => Promise.resolve();
      createGain() {
        return {
          gain: { setValueAtTime: () => 0, linearRampToValueAtTime: () => 0 },
          connect: () => ({}),
        };
      }
      createOscillator() {
        const frequency = { value: 0 };
        return {
          frequency,
          connect: (node: object) => node,
          start: () => started.push(frequency.value),
          stop: () => 0,
        };
      }
    }
    Object.assign(window, { AudioContext: CountingContext, started });
  });
  const played = () => page.evaluate(() => (window as unknown as { started: number[] }).started);

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("Some Pilot", { exact: true })).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  session = false;
  await page.getByRole("button", { name: "Refresh location" }).click();
  const stopped = page.getByRole("alert").filter({ hasText: "Enemy alerts stopped" });
  await expect(stopped).toContainText("your login has ended", { timeout: 15_000 });
  await expect(stopped.getByRole("link", { name: "Log in again" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  await expect.poll(played).toHaveLength(0);
  const askedWhenStopped = asked;

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.mouse.move(0, 0);
  await expect(stopped).toHaveScreenshot("alerts-stopped.png");
  await expect(stopped).toBeVisible();
  await page.getByRole("link", { name: "About and licences" }).click();
  await expect(stopped).toBeVisible();
  await stopped.getByRole("button", { name: "Dismiss" }).click();
  await expect(stopped).toHaveCount(0);
  expect(await played()).toHaveLength(0);
  expect(asked).toBe(askedWhenStopped);
});
