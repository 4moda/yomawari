import type { Page } from "@playwright/test";
import { expect, mockEventStream, test } from "./support/browser.fixture";
import { openSearch } from "./support/system-search";

/**
 * A logged-in character for the system menu. The game client API is answered here, so no command
 * goes to any server, let alone to a game; `commands` collects what the page sent.
 */
async function mockGameClient(page: Page, state: { online: boolean; answer?: string }) {
  const commands: { path: string; body: unknown }[] = [];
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
  await page.route(
    /\/api\/v1\/characters\/\d+\/(online-status|waypoints|information-windows)$/,
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "GET") return route.fulfill({ json: { online: state.online } });
      commands.push({ path, body: request.postDataJSON() as unknown });
      if (state.answer === "scopeMissing") {
        return route.fulfill({
          status: 403,
          json: {
            error: {
              code: "forbidden",
              message: "Game client scope is missing",
              reason: "scopeMissing",
            },
          },
        });
      }
      return route.fulfill({ status: 202, json: { status: state.answer ?? "sent" } });
    },
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  return commands;
}

/** Centres Jita with the search, and says where its ring is on the screen. */
async function findJita(page: Page) {
  const map = page.getByRole("img", { name: "Universe map" });
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  // The dock opens on a pick and moves the middle of the map: wait for it, then close it.
  await page.getByRole("button", { name: "Close the system dock" }).click();
  await expect(map.getByText("Jita", { exact: true })).toBeVisible();
  const ring = await map.getByTestId("selected-ring").locator("circle").boundingBox();
  if (ring === null) throw new Error("no ring");
  return { map, x: ring.x + ring.width / 2, y: ring.y + ring.height / 2 };
}

test("the universe map marks the system that a right-click would act on (server mocked)", async ({
  page,
}) => {
  await mockGameClient(page, { online: true });
  await page.goto("/");
  const { map } = await findJita(page);
  const zoomOut = page.getByRole("button", { name: "Zoom out" });
  for (let i = 0; i < 2; i++) await zoomOut.click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(10\.66666/);
  const name = await map.getByText("Perimeter", { exact: true }).boundingBox();
  if (name === null) throw new Error("Perimeter is not named");
  // A few pixels off the dot, which is at the top middle of the name hanging below it.
  const x = name.x + name.width / 2 + 3;
  const y = name.y - 3;
  const marker = page.getByTestId("target-marker");

  await page.mouse.move(x, y);
  await expect(marker).toHaveText("Perimeter");
  await expect(map).toHaveCSS("cursor", "pointer");
  await expect(page.getByRole("tooltip")).toContainText("Perimeter");
  await expect(page).toHaveScreenshot("universe-map-hover.png");

  // The right-click acts on what was marked, and the mark stays with the menu, away from it.
  await page.mouse.click(x, y, { button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("Perimeter");
  await page.mouse.move(x + 100, y + 100);
  await expect(marker).toHaveText("Perimeter");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("the system menu sends a destination only by the character picked in its submenu (server mocked)", async ({
  page,
}) => {
  const commands = await mockGameClient(page, { online: true });
  await page.goto("/");
  const { x, y } = await findJita(page);

  await page.mouse.click(x, y, { button: "right" });
  const menu = page.getByRole("menu").first();
  await expect(menu).toContainText("Jita");
  await expect(menu).toContainText("The Forge");
  await expect(page.getByRole("menuitem", { name: /zKillboard/ })).toHaveAttribute(
    "href",
    "https://zkillboard.com/system/30000142/",
  );

  // Pressing the parent only opens the submenu.
  await page.getByRole("menuitem", { name: /Set destination/ }).click();
  const character = page.getByRole("menuitem", { name: /Some Pilot/ });
  await expect(character).toBeVisible();
  expect(commands).toEqual([]);
  await expect
    .poll(() => character.locator("img").evaluate((img: HTMLImageElement) => img.complete))
    .toBe(true);
  await expect(page).toHaveScreenshot("system-menu.png");

  await character.click();
  await expect(page.getByRole("status").filter({ hasText: "Some Pilot" })).toContainText(
    "destination set to Jita.",
  );
  expect(commands).toEqual([
    {
      path: "/api/v1/characters/91000001/waypoints",
      body: { systemId: 30000142, mode: "destination" },
    },
  ]);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("the system menu works by the keyboard, and says to log in again without the scope (server mocked)", async ({
  page,
}) => {
  const commands = await mockGameClient(page, { online: true, answer: "scopeMissing" });
  await page.goto("/");
  const { map } = await findJita(page);

  await map.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toContainText("Jita");
  await expect(page.getByRole("menuitem", { name: /Set destination/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitem", { name: /Some Pilot/ })).toBeFocused();
  await page.keyboard.press("Enter");

  const notice = page.getByRole("alert").filter({ hasText: "Some Pilot" });
  await expect(notice).toContainText("not allowed yet.");
  await expect(notice.getByRole("link", { name: "Log in again" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  expect(commands).toMatchObject([{ body: { mode: "waypoint" } }]);
  await expect(map).toBeFocused();
  await expect(page).toHaveScreenshot("system-menu-log-in-again.png");

  // The Menu key opens it too, and Escape closes it.
  await page.keyboard.press("ContextMenu");
  await expect(page.getByRole("menu")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(commands).toHaveLength(1);
});

test("the system menu dims a character who is not in the game, also on the dock's name (server mocked)", async ({
  page,
}) => {
  const commands = await mockGameClient(page, { online: false });
  await page.goto("/");
  const { x, y } = await findJita(page);
  // The click opens the dock again; the menu of its system is on its name too.
  await page.mouse.click(x, y);
  await page.getByRole("heading", { level: 2, name: /^Jita/ }).click({ button: "right" });

  await expect(page.getByRole("menuitem", { name: /Show info/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.getByRole("menuitem", { name: /Add waypoint/ }).click();
  const character = page.getByRole("menuitem", { name: /Some Pilot/ });
  await expect(character).toHaveAttribute("aria-disabled", "true");
  await expect(character).toContainText("offline");
  await expect(page).toHaveScreenshot("system-menu-offline.png");
  await character.click({ force: true });
  expect(commands).toEqual([]);
});

test("the system menu sends nothing by a held Enter (server mocked)", async ({ page }) => {
  const commands = await mockGameClient(page, { online: true });
  await page.goto("/");
  const { map } = await findJita(page);

  await map.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: /Set destination/ })).toBeFocused();
  // Held: a second keydown of a key that is still down is an auto-repeat.
  await page.keyboard.down("Enter");
  const character = page.getByRole("menuitem", { name: /Some Pilot/ });
  await expect(character).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await expect(character).toBeVisible();
  expect(commands).toEqual([]);

  // A press of its own sends.
  await page.keyboard.up("Enter");
  await page.keyboard.press("Enter");
  await expect.poll(() => commands).toHaveLength(1);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true });

  test("the system menu and its characters stay on the screen (server mocked)", async ({
    page,
  }) => {
    const commands = await mockGameClient(page, { online: true });
    await page.goto("/");
    const { x, y } = await findJita(page);

    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await expect(page.getByRole("menu")).toContainText("Jita");
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.getByRole("menuitem", { name: /Add waypoint/ }).tap();
    const character = page.getByRole("menuitem", { name: /Some Pilot/ });

    await expect(character).toBeInViewport({ ratio: 1 });
    for (const menu of await page.getByRole("menu").all()) {
      await expect(menu).toBeInViewport({ ratio: 1 });
    }
    await expect(page).toHaveScreenshot("system-menu-phone.png");
    await character.tap();
    await expect.poll(() => commands).toMatchObject([{ body: { mode: "waypoint" } }]);
  });
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a long press opens the system menu (server mocked)", async ({ page }) => {
    const commands = await mockGameClient(page, { online: true });
    await page.goto("/");
    const { x, y } = await findJita(page);

    // Playwright has no long press: Chromium's own touch events, held past the 700 ms.
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await expect(page.getByRole("menu")).toContainText("Jita");
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

    // Lifting the finger picks nothing: the menu stays, and nothing is sent.
    await expect(page.getByRole("menu")).toHaveCount(1);
    await page.getByRole("menuitem", { name: /Set destination/ }).tap();
    await expect(page.getByRole("menuitem", { name: /Some Pilot/ })).toBeVisible();
    expect(commands).toEqual([]);
  });
});
