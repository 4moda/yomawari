import { expect, mockEventStream, test } from "./support/browser.fixture";
import { openSearch } from "./support/system-search";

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
  test.slow(); // waits for a few polls of the location, 7 s apart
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
  await expect(page).toHaveScreenshot("player-location.png", { fullPage: true });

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
  await expect(page.getByText("Some Pilot is in Jita.")).toBeAttached(nextPoll);
  await expect(layer).toHaveAttribute("transform", dragged ?? "");
  // Not following: the selection stays too.
  await expect(selected).toContainText("Perimeter");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("player-location-not-following.png", { fullPage: true });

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
  await expect(page).toHaveScreenshot("player-location-far-out.png", { fullPage: true });
  await follow.click();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(selected).toContainText("Jita");

  // J-space is not on the map: a note instead of the marker, and the dock still shows the system.
  location = { systemId: 31000005 }; // Thera
  await expect(page.getByText("You are in Thera, which is not on the universe map.")).toBeVisible(
    nextPoll,
  );
  await expect(marker).toHaveCount(0);
  await expect(selected).toContainText("Thera");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("player-location-off-map.png", { fullPage: true });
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
  await expect(page).toHaveScreenshot("player-location-scope-missing.png", { fullPage: true });
});
