import { expect, mockEventStream, test } from "./support/browser.fixture";
import { expectLightScreenshot } from "./support/light-theme";
import { latestFile, nobody, report, side } from "./support/recent-kills";
import { openSearch } from "./support/system-search";

test("the universe map marks enemies seen and enemy losses (server mocked)", async ({ page }) => {
  // The ages count up: they are held still, at the time of the answers.
  await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
  // Portraits and logos come from CCP's image server: plain squares stand in for them.
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  await page.route("**/api/v1/characters/*/contact-lists", (route) =>
    route.fulfill({
      json: {
        contactLists: [
          {
            source: "character",
            entries: [
              { targetKind: "character", targetId: 20, standing: -10 },
              { targetKind: "character", targetId: 60, standing: -10 },
            ],
          },
        ],
      },
    }),
  );
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({
      json: latestFile(
        [
          // Jita: three new enemies and a loss.
          report(30000142, side(10, [25, 26, 27], 90), side(20, [25], 150)),
          // Perimeter: eight a while ago, shown as a number.
          report(30000144, side(30, [25, 25, 25, 26, 26, 26, 27, 27], 6 * 60 + 30), nobody),
          // New Caldari: a stale one, standing still.
          report(30000145, side(50, [26], 8 * 60 + 40), nobody),
          // Maurasi: only a loss, to one who is in Jita since.
          report(30000140, nobody, side(60, [27], 4 * 60 + 30)),
        ],
        { lossesBy: side(10, [25], 0).pilots },
      ),
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  // Far out: dots only.
  await expect(map.locator("[data-system]")).toHaveCount(4);
  await expect(map.getByText("3 pilots \u00b7 1:30")).toHaveCount(0);
  await expect(page).toHaveScreenshot("universe-map-reports-far.png", { fullPage: true });

  await (await openSearch(page)).fill("Jita");
  await page.getByRole("list", { name: "Matching systems" }).getByRole("button").first().click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByText("3 pilots \u00b7 1:30")).toBeVisible();
  await expect(map.getByText("8 pilots \u00b7 6:30")).toBeVisible();
  await expect(page).toHaveScreenshot("universe-map-reports.png", { fullPage: true });
  await expectLightScreenshot(page, "universe-map-reports-light.png", { fullPage: true });

  // A mouse resting on Jita's dot shows its card.
  const jita = await map.locator('[data-system="30000142"] circle[class*=ring]').boundingBox();
  if (jita === null) throw new Error("Jita has no ring");
  await page.mouse.move(jita.x + jita.width / 2, jita.y + jita.height / 2);
  const card = page.getByRole("tooltip");
  await expect(card).toContainText("Jita");
  await expect(card).not.toContainText("zKillboard");
  await expect
    .poll(() =>
      card
        .locator("img")
        .evaluateAll((imgs) => imgs.every((img) => (img as HTMLImageElement).complete)),
    )
    .toBe(true);
  await expect(page).toHaveScreenshot("universe-map-report-card.png", { fullPage: true });

  // It goes when the map is pressed.
  await page.mouse.down();
  await expect(card).toHaveCount(0);
  await page.mouse.up();
});

test("the player's portrait leaves the report on its own system in sight (server mocked)", async ({
  page,
}) => {
  // The ages count up: they are held still, at the time of the answers.
  await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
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
  // Six new enemies in Jita, shown as a number at the top of the ring.
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({
      json: latestFile([report(30000142, side(10, [25, 25, 26, 26, 27, 27], 90), nobody)]),
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  const label = map.getByText("6 pilots \u00b7 1:30");
  await expect(label).toBeVisible();
  const marker = page.getByTestId("pilot-marker");
  await expect(marker.locator("image")).toBeVisible();

  const portrait = await marker.locator("image").boundingBox();
  const badge = await map.locator("[data-system] circle").nth(1).boundingBox();
  const text = await label.boundingBox();
  if (portrait === null || badge === null || text === null) throw new Error("not drawn");
  expect(portrait.y + portrait.height).toBeLessThanOrEqual(badge.y);
  expect(portrait.y + portrait.height).toBeLessThanOrEqual(text.y);
  await expect(page).toHaveScreenshot("universe-map-report-here.png", { fullPage: true });
});

test("a full report card stays inside the map near mid-height (server mocked)", async ({
  page,
}) => {
  // The ages count up: they are held still, at the time of the answers.
  await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  // Ten enemies and ten losses, each with a line of its own.
  const ten = [25, 25, 25, 25, 26, 26, 26, 27, 27, 27];
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({
      json: latestFile([report(30000142, side(100, ten, 90), side(200, ten, 150))]),
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("list", { name: "Matching systems" }).getByRole("button").first().click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  // The dock leaves the map too low for so full a card: close it.
  await page.getByRole("button", { name: "Close the system dock" }).click();
  const dot = await map
    .locator('[data-system="30000142"] circle[class*=ring]')
    .first()
    .boundingBox();
  if (dot === null) throw new Error("Jita has no ring");
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);

  const card = page.getByRole("tooltip");
  await expect(card).toContainText("+8 more kills");
  const frame = await map.boundingBox();
  const box = await card.boundingBox();
  if (frame === null || box === null) throw new Error("not drawn");
  expect(box.x).toBeGreaterThanOrEqual(frame.x);
  expect(box.y).toBeGreaterThanOrEqual(frame.y);
  expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
  expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
  // All of it: nothing is cut off by the card's own limit.
  expect(await card.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
});
