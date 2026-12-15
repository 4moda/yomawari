import { expect, test } from "./support/browser.fixture";

test("a new enemy report nearby raises an alert, also from a hidden tab (server mocked)", async ({
  page,
}) => {
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({
      json: {
        loginAvailable: true,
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

  // Intel as the server tells it, each line written just now.
  const lines: object[] = [];
  const say = (systemId: number, ship: string) =>
    lines.push({
      systemId,
      gateSystemId: null,
      reportedAt: new Date(Date.now()).toISOString(),
      status: "sighting",
      pilots: [],
      ships: [{ shipTypeId: 22456, shipGroupId: 541, shipName: ship, count: 2 }],
      count: null,
      notes: [],
    });
  // There before the page is opened: no news.
  say(30000144, "Sabre");
  await page.route("**/api/intel/reports?*", (route) =>
    route.fulfill({
      json: { reports: lines, personalized: true, observedAt: new Date().toISOString() },
    }),
  );
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  // Not a region's name: following zooms in on the character, where regions are not named.
  await expect(map.getByText("Some Pilot", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText("Perimeter");
  const alerts = page.getByRole("region", { name: "Enemy alerts" });
  await expect(alerts.getByRole("listitem")).toHaveCount(0);

  const enable = page.getByRole("button", { name: "Sound off — click to enable" });
  await expect(enable).toBeVisible();
  await expect(page.getByRole("banner")).toHaveScreenshot("header-sound-off.png", {
    mask: [page.getByRole("banner").locator("img")],
  });
  await enable.click();
  await expect(enable).toHaveCount(0);

  // The tab goes behind the game: what is new is still asked for, and heard.
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  say(30000145, "Loki");
  await expect(alerts.getByRole("listitem")).toContainText("New Caldari", { timeout: 25_000 });
  await expect(alerts.getByRole("listitem")).toContainText("Loki");
  await expect.poll(played).not.toHaveLength(0);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // The character's own system: the other sound, and its card on top.
  const before = (await played()).length;
  say(30000142, "Stratios");
  await expect(alerts.getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });
  await expect(alerts.getByRole("listitem").first()).toContainText("Jita");
  await expect.poll(async () => (await played()).length - before).toBe(4);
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
    ],
  });

  // On Capsuleers too: the card stays.
  await page.getByRole("link", { name: "Capsuleers" }).click();
  await expect(alerts.getByRole("listitem")).toHaveCount(2);
  await expect(alerts.getByRole("listitem").first()).toBeVisible();

  // In the feed's window too.
  await page.getByRole("link", { name: "Intel", exact: true }).click();
  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Open the feed in its own window" }).click();
  const own = await opened;
  await expect(own.getByRole("region", { name: "Enemy alerts" })).toContainText("Jita");

  // A card goes to Intel, takes the map to its system, and goes.
  await page.getByRole("link", { name: "Capsuleers" }).click();
  await alerts.getByRole("button", { name: /Jita/ }).click();
  await expect(alerts.getByRole("listitem")).toHaveCount(1);
  await expect(page).toHaveURL(/#\/$/);
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
});

test("the alerts say that they stopped when the session ends behind the game (server mocked)", async ({
  page,
}) => {
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({
      json: {
        loginAvailable: true,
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
  const stopped = page.getByRole("alert").filter({ hasText: "Enemy alerts stopped" });
  await expect(stopped).toContainText("your login has ended", { timeout: 15_000 });
  await expect(stopped.getByRole("link", { name: "Log in again" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  await expect.poll(played).toHaveLength(2);
  const askedWhenStopped = asked;

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.mouse.move(0, 0);
  await expect(stopped).toHaveScreenshot("alerts-stopped.png");
  await page.getByRole("link", { name: "Capsuleers" }).click();
  await expect(stopped).toBeVisible();
  await page.getByRole("link", { name: "About and licences" }).click();
  await expect(stopped).toBeVisible();
  await stopped.getByRole("button", { name: "Dismiss" }).click();
  await expect(stopped).toHaveCount(0);
  expect(await played()).toHaveLength(2);
  expect(asked).toBe(askedWhenStopped);
});
