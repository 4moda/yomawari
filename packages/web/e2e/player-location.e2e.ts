import { expect, mockEventStream, test } from "./support/browser.fixture";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";
import { openSearch } from "./support/system-search";
import { logOut } from "./support/log-out";

test("a real test-server login without location permission offers to log in again", async ({
  page,
}) => {
  await page.unroute("**/api/v1/characters/*/location");
  await page.goto("/");
  await expect(page.getByRole("banner")).toContainText("Test Pilot");
  await expect(page.getByRole("link", { name: "Log in again" })).toBeVisible();
  await expect(page.getByTestId("pilot-marker")).toHaveCount(0);
});

test("the universe map marks the player, follows and selects it until dragged away (server mocked)", async ({
  page,
}) => {
  let location: object = { systemId: 30000142 }; // Jita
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
  await page.route("**/api/v1/characters/*/location", (route) => route.fulfill({ json: location }));
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  const nextPoll = { timeout: 15_000 };

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  const layer = map.locator("g").first();
  const marker = page.getByTestId("pilot-marker");
  const selected = page.getByRole("region", { name: "Selected system" });
  const follow = page.getByRole("button", { name: "Follow my location" });

  // Following by default: the map goes to Jita at 24x.
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(page.getByText("Some Pilot is in Jita.")).toBeAttached();
  await expect(map.getByText("Jita", { exact: true })).toBeVisible();
  // Following selects the character's system too, without opening the dock by itself.
  await expect(selected).toHaveCount(0);
  // The portrait, from CCP's image server (mocked above), with the name beside it.
  await expect(marker.locator("image")).toHaveAttribute(
    "href",
    "https://images.evetech.net/characters/91000001/portrait?size=64",
  );
  await expect(marker.getByText("Some Pilot", { exact: true })).toBeVisible();
  // The portrait stands above Jita's dot, which is at the top middle of the name below it.
  const portrait = await marker.locator("image").boundingBox();
  const name = await map.getByText("Jita", { exact: true }).boundingBox();
  if (portrait === null || name === null) throw new Error("the portrait or name is not drawn");
  expect(Math.abs(portrait.x + portrait.width / 2 - (name.x + name.width / 2))).toBeLessThan(3);
  expect(name.y - (portrait.y + portrait.height)).toBeGreaterThan(6);
  expect(name.y - (portrait.y + portrait.height)).toBeLessThan(18);
  await expect(page).toHaveScreenshot("player-location.png", {
    fullPage: true,
  });

  // The portrait keeps its size at any zoom.
  const size = async () => (await marker.locator("image").boundingBox())?.height ?? 0;
  const near = await size();
  expect(near).toBeCloseTo(20, 0);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(36\)$/);
  expect(await size()).toBeCloseTo(near, 0);

  // The character jumps: the map follows, at the zoom the user chose.
  const atTheStart = await layer.getAttribute("transform");
  location = { systemId: 30000144 }; // Perimeter
  await page.getByRole("button", { name: "Refresh location" }).click();
  await expect(page.getByText("Some Pilot is in Perimeter.")).toBeAttached(nextPoll);
  await expect(layer).not.toHaveAttribute("transform", atTheStart ?? "");
  await expect(layer).toHaveAttribute("transform", /scale\(36\)$/);
  // Picked by the search, the character's system opens the dock.
  await (await openSearch(page)).fill("Perimeter");
  await page.getByRole("button", { name: /^Perimeter/ }).click();
  await expect(selected).toContainText("0 jumps from you");
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(400); // the 200 ms glide has ended, so the drag starts from there

  // A drag stops following, and the next jump leaves the map where it is.
  const box = await map.boundingBox();
  if (box === null) throw new Error("the map is not drawn");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 5 });
  await page.waitForTimeout(150); // held still, so the map does not coast
  await page.mouse.up();
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  const dragged = await layer.getAttribute("transform");
  location = { systemId: 30000142 };
  await page.getByRole("button", { name: "Refresh location" }).click();
  await expect(page.getByText("Some Pilot is in Jita.")).toBeAttached(nextPoll);
  await expect(layer).toHaveAttribute("transform", dragged ?? "");
  // Not following: the selection stays too.
  await expect(selected).toContainText("Perimeter");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("player-location-not-following.png", {
    fullPage: true,
  });

  // The choice is remembered, and so is where the map was left (#142).
  await page.reload();
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  await expect(layer).toHaveAttribute("transform", dragged ?? "");

  // As a first visit: from far out, switching it on again goes to the character.
  await page.evaluate(() => {
    localStorage.removeItem("yomawari.map-view");
  });
  await page.reload();
  await expect(layer).toHaveAttribute("transform", /scale\(2\.25\)$/);
  await expect(selected).toHaveCount(0);
  await expect(marker).toBeVisible();
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("player-location-far-out.png", {
    fullPage: true,
  });
  await follow.click();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(selected).toContainText("Jita");

  // J-space is not on the map: a note instead of the marker, and the dock still shows the system.
  location = { systemId: 31000005 }; // Thera
  await page.getByRole("button", { name: "Refresh location" }).click();
  await expect(page.getByText("You are in Thera, which is not on the universe map.")).toBeVisible(
    nextPoll,
  );
  await expect(marker).toHaveCount(0);
  await expect(selected).toContainText("Thera");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("player-location-off-map.png", {
    fullPage: true,
  });
});

test("the universe map asks to log in again when the location scope is missing (server mocked)", async ({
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
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({
      status: 403,
      json: {
        error: { code: "forbidden", message: "Location scope is missing", reason: "scopeMissing" },
      },
    }),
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

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Log in again" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  await expect(page.getByRole("button", { name: "Follow my location" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh location" })).toHaveCount(0);
  await expect(page).toHaveScreenshot("player-location-scope-missing.png", {
    fullPage: true,
  });
});

test("fake SSO uses the permitted Local log privately and falls back when it cannot read it", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const requests: string[] = [];
  const consoleMessages: string[] = [];
  page.on("request", (request) => requests.push(request.url() + (request.postData() ?? "")));
  page.on("console", (message) => consoleMessages.push(message.text()));
  let esiCalls = 0;
  await page.route("**/api/v1/characters/*/location", (route) => {
    expect(new URL(route.request().url()).pathname).toBe("/api/v1/characters/90000001/location");
    expect(route.request().method()).toBe("GET");
    expect(route.request().postData()).toBeNull();
    esiCalls++;
    return route.fulfill({ json: { systemId: 30000142 } });
  });
  await useSyntheticLogFolder(page);
  await page.addInitScript(() => {
    Object.defineProperty(FileSystemHandle.prototype, "queryPermission", {
      configurable: true,
      value(this: FileSystemHandle): Promise<PermissionState> {
        if (this.name === "Chatlogs") {
          return Promise.resolve(
            sessionStorage.getItem("denySyntheticFolder") ? "denied" : "granted",
          );
        }
        return Promise.resolve("granted");
      },
    });
  });
  await page.clock.install();
  await page.goto("/");
  await expect(page.getByText("Test Pilot is in Jita.")).toBeAttached();
  const move = (system: string, characterId: number) =>
    appendIntelLog(
      page,
      "Local",
      [
        {
          speaker: "EVE System",
          text: "Channel changed to Local : " + system,
          time: new Date().toISOString(),
        },
      ],
      characterId,
    );
  await move("Amarr", 90000002);
  await page.evaluate(() => {
    window.location.hash = "/settings";
  });
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await page.getByRole("button", { name: "Close settings" }).click();
  // Only the fallback can be refreshed by hand.
  const refresh = page.getByRole("button", { name: "Refresh location" });
  await expect(refresh).toBeVisible();
  await expect(page.getByText("Test Pilot is in Jita.")).toBeAttached();
  await expect(page.getByRole("button", { name: /Sound off/ })).toHaveCount(0);

  const map = page.getByRole("img", { name: "Universe map" });
  const layer = map.locator("g").first();
  const savedMap = () => page.evaluate(() => localStorage.getItem("yomawari.map-view"));
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(savedMap).toMatch(/^\{"k":16,/);

  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  const dock = page.getByRole("region", { name: "Selected system" });
  await expect(dock).toContainText("Jita");
  // The dock updates before the search glide ends. Capture the completed, persisted 24x view,
  // not the explicitly zoomed-out 16x view or an unset value from before the glide.
  await expect.poll(savedMap).toMatch(/^\{"k":24,/);
  const originalView = await savedMap();
  await move("Perimeter", 90000001);
  await expect(page.getByText("Test Pilot is in Perimeter.")).toBeAttached();
  await expect(refresh).toHaveCount(0);
  const localEsiCalls = esiCalls;
  await appendIntelLog(
    page,
    "Local",
    [
      {
        text: "local-privacy-probe-73f4",
        time: new Date().toISOString(),
      },
    ],
    90000001,
  );
  await page.clock.runFor(2100);
  await expect(page.getByText("Test Pilot is in Perimeter.")).toBeAttached();
  await move("New Caldari", 90000001);
  await expect(page.getByText("Test Pilot is in New Caldari.")).toBeAttached();
  expect(esiCalls).toBe(localEsiCalls);
  // The dock shows the ringed system, also when the location comes from the Local log.
  await expect(dock).toContainText("New Caldari");
  // After looking at another system, switching following on again brings both back.
  const follow = page.getByRole("button", { name: "Follow my location" });
  await follow.click();
  await expect(dock).toContainText("New Caldari");
  const jita = await map.getByText("Jita", { exact: true }).boundingBox();
  if (jita === null) throw new Error("Jita is not drawn");
  await page.mouse.click(jita.x + jita.width / 2, jita.y - 4); // its dot, just above the name
  await expect(dock).toContainText("Jita");
  await follow.click();
  await expect(dock).toContainText("New Caldari");
  expect(await savedMap()).toBe(originalView);
  const saved = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("yomawari"))
      .map((key) => localStorage.getItem(key)),
  );
  expect(saved.join(" ")).not.toMatch(
    /local-privacy-probe-73f4|New Caldari|Perimeter|30000144|30000145/,
  );

  await page.reload();
  await expect(page.getByText("Test Pilot is in New Caldari.")).toBeAttached();
  expect(esiCalls).toBe(localEsiCalls);
  await page.evaluate(() => {
    sessionStorage.setItem("denySyntheticFolder", "1");
  });
  await expect(page.getByRole("button", { name: "Resume reading intel logs" })).toBeVisible();
  await expect(page.getByText("Test Pilot is in Jita.")).toBeAttached();
  await expect(page.getByText("Test Pilot is in New Caldari.")).toHaveCount(0);
  let before = esiCalls;
  await page.getByRole("button", { name: "Refresh location" }).click();
  await expect.poll(() => esiCalls).toBe(before + 1);
  before = esiCalls;
  await page.clock.fastForward(290_000);
  expect(esiCalls).toBe(before);
  await page.clock.fastForward(12_000);
  await expect.poll(() => esiCalls).toBe(before + 1);
  before = esiCalls;
  await page.clock.fastForward(2_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.clock.runFor(2_100);
  expect(esiCalls).toBe(before);

  await page.evaluate(() => {
    sessionStorage.removeItem("denySyntheticFolder");
  });
  await expect(page.getByText("Test Pilot is in New Caldari.")).toBeAttached();
  await logOut(page);
  await expect(page.getByTestId("pilot-marker")).toHaveCount(0);
  before = esiCalls;
  await page.clock.fastForward(302_000);
  expect(esiCalls).toBe(before);
  // The open dock reads the public kill file of each system it shows, as for a clicked one.
  const others = requests.filter(
    (url) => !/\/killmails\/v1\/systems\/\d+\/history\.json$/.test(url),
  );
  for (const output of [others.join("\n"), consoleMessages.join("\n")]) {
    expect(decodeURIComponent(output)).not.toMatch(
      /local-privacy-probe-73f4|Channel changed to Local|New Caldari|Perimeter|30000144|30000145/,
    );
  }
});
