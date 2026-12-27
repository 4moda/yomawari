import type { Page } from "@playwright/test";
import { expect, mockEventStream, test } from "./support/browser.fixture";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";

const MAIN = 91000001;
const SCOUT = 91000002;
const HAULER = 91000003;
const RESTING = 91000004;
/** Jita, New Caldari (one jump away), and Jita again. */
const systems = new Map([
  [MAIN, 30000142],
  [SCOUT, 30000145],
  [HAULER, 30000142],
  [RESTING, 30002187],
]);
const colors = new Map([
  [MAIN, "#5fa8d3"],
  [SCOUT, "#d38f5f"],
  [HAULER, "#7fc46f"],
]);
const idOf = (url: string) => Number(/characters\/(\d+)/.exec(url)?.[1]);

/** Four characters in one browser, one of them not in the game (server mocked). */
async function mockCharacters(page: Page) {
  const added = (characterId: number, characterName: string) => ({
    characterId,
    characterName,
    scopes: [],
    loginRequired: false,
  });
  let linkedCharacters = [
    added(SCOUT, "Scout Pilot"),
    added(HAULER, "Hauler Pilot"),
    added(RESTING, "Resting Pilot"),
  ];
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({
      json: {
        loginAvailable: true,
        eventStream: mockEventStream,
        session: {
          characterId: MAIN,
          characterName: "Some Pilot",
          scopes: [],
          createdAt: "2026-12-08T12:00:00.000Z",
          expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        },
        linkedCharacters,
      },
    }),
  );
  await page.route("**/api/v1/sessions/current/characters/*", (route) => {
    const id = idOf(route.request().url());
    linkedCharacters = linkedCharacters.filter(({ characterId }) => characterId !== id);
    return route.fulfill({ status: 204 });
  });
  const asked: string[] = [];
  await page.route("**/api/v1/characters/*/location", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ json: { systemId: systems.get(idOf(route.request().url())) } });
  });
  await page.route("**/api/v1/characters/*/online-status", (route) =>
    route.fulfill({ json: { online: idOf(route.request().url()) !== RESTING } }),
  );
  await page.route("**/api/v1/characters/*/jump-bridges", (route) => {
    const id = idOf(route.request().url());
    const link = (from: number, to: number) => ({ from, to, kind: "jumpBridge" });
    // Jita to Urlen for everyone; Perimeter to Kylmabe not for the scout.
    const bridges = [link(30000139, 30000142), ...(id === SCOUT ? [] : [link(30000124, 30000144)])];
    return route.fulfill({ json: { bridges } });
  });
  await page.route("https://images.evetech.net/**", (route) => {
    const fill = colors.get(idOf(route.request().url())) ?? "#999999";
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="${fill}"/></svg>`,
    });
  });
  return asked;
}

test("one pick sends a destination to everyone in the game (server mocked)", async ({ page }) => {
  await mockCharacters(page);
  const sent: { id: number; body: unknown }[] = [];
  await page.route("**/api/v1/characters/*/waypoints", (route) => {
    const request = route.request();
    sent.push({ id: idOf(request.url()), body: request.postDataJSON() as unknown });
    return route.fulfill({ status: 202, json: { status: "sent" } });
  });
  await page.goto("/");
  await expect(page.getByTestId("pilot-marker")).toHaveCount(3);
  await page.getByRole("button", { name: "Search systems" }).click();
  await page.getByLabel("Find a system").fill("Perimeter");
  await page.getByRole("button", { name: /^Perimeter/ }).click();
  await mapAtRest(page);
  await page.getByRole("heading", { level: 2, name: /^Perimeter/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Set destination/ }).click();
  await expect(page.getByRole("menuitem", { name: /Resting Pilot/ })).toContainText("offline");
  await expect(page.getByRole("menu").last()).toHaveScreenshot(
    "several-characters-destination.png",
  );
  expect(sent).toEqual([]);

  await page.getByRole("menuitem", { name: "All characters" }).click();
  for (const name of ["Some Pilot", "Scout Pilot", "Hauler Pilot"]) {
    await expect(page.getByText(`${name}: destination set to Perimeter.`)).toBeVisible();
  }
  const body = { systemId: 30000144, mode: "destination" };
  expect(sent.sort((a, b) => a.id - b.id)).toEqual(
    [MAIN, SCOUT, HAULER].map((id) => ({ id, body })),
  );
});

/** Until a glide of the map has ended: its zoom stays the same, so that cannot tell. */
async function mapAtRest(page: Page) {
  const layer = page.getByRole("img", { name: "Universe map" }).locator("g").first();
  let last: string | null = null;
  await expect
    .poll(
      async () => {
        const before = last;
        last = await layer.getAttribute("transform");
        return last === before;
      },
      { intervals: [200] },
    )
    .toBe(true);
}

test("several characters are watched at once, whoever the map follows (server mocked)", async ({
  page,
}) => {
  await mockCharacters(page);
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  const pilots = page.getByTestId("pilot-marker");
  await expect(pilots).toHaveCount(3);
  await expect(page.getByText("Scout Pilot is in New Caldari.")).toBeAttached();
  await expect(page.getByText("Resting Pilot is in")).toHaveCount(0);

  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await page.getByRole("button", { name: "Search systems" }).click();
  await page.getByLabel("Find a system").fill("Perimeter");
  await page.getByRole("button", { name: /^Perimeter/ }).click();
  const dock = page.getByRole("region", { name: "Selected system" });
  await expect(dock).toContainText("1 jump from Some Pilot");
  await mapAtRest(page);
  await page.getByRole("button", { name: "Close the system dock" }).click();
  await expect(map.getByText("3/4", { exact: true })).toBeVisible();
  await mapAtRest(page);
  await expect(page).toHaveScreenshot("several-characters.png");

  // The map follows the one that logged in first, until another is chosen.
  await page.getByRole("button", { name: "Following Some Pilot" }).click();
  const choices = page.getByRole("list", { name: "Follow a character" });
  await expect(choices.getByRole("button", { name: /^Resting Pilot/ })).toContainText("offline");
  await expect(page).toHaveScreenshot("several-characters-follow.png");
  const before = await map.locator("g").first().getAttribute("transform");
  await choices.getByRole("button", { name: "Scout Pilot" }).click();
  await expect(page.getByRole("button", { name: "Following Scout Pilot" })).toBeFocused();
  await expect(map.locator("g").first()).not.toHaveAttribute("transform", before ?? "");
  await expect(pilots).toHaveCount(3);

  // The feed's jumps can be those of one of them; nothing else changes.
  const whose = page.getByRole("combobox", { name: "Character" });
  await whose.selectOption("Resting Pilot");
  await expect(page.getByText("Jumps need your character's location.")).toBeVisible();
  await whose.selectOption("Hauler Pilot");
  await expect(page.getByText("Jumps need your character's location.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Following Scout Pilot" })).toBeVisible();
  await expect(pilots).toHaveCount(3);

  const banner = page.getByRole("banner");
  await banner.getByLabel("Characters: Some Pilot").click();
  await mapAtRest(page);
  await expect(page).toHaveScreenshot("several-characters-menu.png");
  await banner.getByRole("button", { name: "Remove Hauler Pilot from this browser" }).click();
  await expect(pilots).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole("button", { name: "Following Scout Pilot" })).toBeVisible();
});

test("an alert says which characters are near (server mocked)", async ({ page }) => {
  // Clear of UTC midnight, so that the log stays one day's file.
  const now = Date.now();
  const time = now % 86_400_000 > 86_400_000 - 60_000 ? now - 60_000 : now;
  await page.clock.setFixedTime(time);
  await mockCharacters(page);
  await page.route("**/api/v1/characters/*/settings", (route) =>
    route.fulfill({
      json: {
        intelChannels: ["North Intel"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: false,
        theme: "dark",
      },
    }),
  );
  await useSyntheticLogFolder(page);
  await page.goto("/");
  await expect(page.getByTestId("pilot-marker")).toHaveCount(3);
  // Older than the page: no news.
  await appendIntelLog(page, "North Intel", [
    { text: "Perimeter  Sabre x2", time: new Date(time - 15_000).toISOString() },
  ]);
  await page.evaluate(() => {
    window.location.hash = "/settings";
  });
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByRole("dialog").getByText("1 line read", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "/";
  });
  await expect(page.getByTestId("pilot-marker")).toHaveCount(3);
  await page.clock.setFixedTime(time + 1_000);
  await appendIntelLog(page, "North Intel", [
    { text: "New Caldari  Loki x2", time: new Date(time + 1_000).toISOString() },
  ]);
  const alerts = page.getByRole("region", { name: "Enemy alerts" });
  await expect(alerts).toContainText("Scout Pilot: 0 jumps", { timeout: 25_000 });
  await expect(alerts).toContainText("Some Pilot: 1 jump");
  // Whoever the feed is for, the alert stays.
  const feed = page.getByRole("region", { name: "Recent reports" });
  await feed.getByRole("combobox", { name: "Character" }).selectOption("Some Pilot");
  await expect(feed.getByRole("img", { name: "Scout Pilot" })).toHaveCount(0);
  await expect(alerts).toContainText("Scout Pilot: 0 jumps");
  await feed.getByRole("combobox", { name: "Character" }).selectOption("All characters");
  await expect(feed.getByRole("img", { name: "Scout Pilot" })).toBeVisible();
  await mapAtRest(page);
  await expect(page).toHaveScreenshot("several-characters-alert.png", {
    mask: [page.locator("time")],
  });
});
