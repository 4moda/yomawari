import type { Page, WebSocketRoute } from "@playwright/test";
import { expect, mockEventStream, test } from "./support/browser.fixture";
import { expectLightScreenshot } from "./support/light-theme";
import {
  ago,
  latestFile,
  nobody,
  report,
  side,
  type FileKillmail,
  type SystemReportSpec,
} from "./support/recent-kills";

async function mockUpdates(page: Page, initialSequence: number) {
  let socket: WebSocketRoute | undefined;
  let sequence = initialSequence;
  await page.routeWebSocket(/ws:\/\/(killmails\.test\/|localhost:\d+\/\?v=1&ticket=)/, (route) => {
    socket = route;
  });
  return (current: ReturnType<typeof latestFile>, systemId: number) => {
    if (socket === undefined) throw new Error("Report socket has not opened");
    const { generatedAt, names, tickers } = current;
    const killmails = current.killmails
      .filter((kill) => kill.systemId === systemId)
      .map((kill) => ({ ...kill, sequence: ++sequence }));
    socket.send(
      JSON.stringify({
        v: 1,
        type: "killmail.observed",
        id: String(sequence),
        at: generatedAt,
        names,
        tickers,
        killmails,
      }),
    );
  };
}

test.describe("with the clock in UTC", () => {
  test.use({ timezoneId: "UTC" });

  test("the feed says until when the server is blocked from the live feed (server mocked)", async ({
    page,
  }) => {
    // The ages count up: they are held still, at the time of the answers.
    await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
    await page.route("**/killmails/v1/latest.json", (route) =>
      route.fulfill({
        json: latestFile([], { blockedUntil: "2026-12-12T13:05:00.000Z" }),
      }),
    );

    await page.goto("/");
    const feed = page.getByRole("region", { name: "Recent reports" });
    await expect(feed.getByRole("alert")).toHaveText(
      "The live killmail feed is blocked until 13:05. No new reports before then.",
    );
    // The blocked notice can arrive before the map and the initial location check.
    await expect(feed).not.toContainText("Waiting for the universe map…");
    await expect(feed).toContainText("Jumps need your character's location.");
    await expect(feed).toHaveScreenshot("report-feed-blocked.png");

    // Also when the feed has its own window.
    const opened = page.context().waitForEvent("page");
    await feed.getByRole("button", { name: "Open the feed in its own window" }).click();
    const own = (await opened).getByRole("region", { name: "Recent reports" });
    await expect(own.getByRole("alert")).toHaveText(/feed is blocked until 13:05/);
  });
});

test("the map and the feed say since when the kill reports are out of date (server mocked)", async ({
  page,
}) => {
  await page.clock.setFixedTime("2026-12-12T12:20:00.000Z");
  let current = false;
  await page.route("**/killmails/v1/latest.json", (route) => {
    const file = latestFile([report(30000142, side(10, [25], 0), nobody)]);
    const updatedAt = current ? "2026-12-12T12:10:00.000Z" : file.coverage.updatedAt;
    return route.fulfill({
      headers: { Date: "Sat, 12 Dec 2026 12:20:00 GMT" },
      json: { ...file, coverage: { ...file.coverage, updatedAt } },
    });
  });

  await page.goto("/");
  const text = "Kill reports are out of date. Last update: Dec 12, 12:00 EVE.";
  const feed = page.getByRole("region", { name: "Recent reports" });
  await expect(feed.getByRole("alert")).toHaveText(text);
  await expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();
  await expect(feed).toContainText("Jumps need your character's location.");
  await expect(page).toHaveScreenshot("reports-out-of-date.png");

  // No new kill, but the feed was working 10 minutes ago: nothing is wrong.
  current = true;
  await page.reload();
  await expect(feed).toContainText("No reports in the last 10 minutes.");
  await expect(page.getByText("Kill reports are out of date")).toHaveCount(0);
});

test("the feed lists the reports, filters them and takes the map to a clicked one (server mocked)", async ({
  page,
}) => {
  await page.clock.install();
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
  // In Jita, with following off so that the map stays where the test puts it.
  await page.addInitScript(() => {
    localStorage.setItem("yomawari.follow-player", "off");
  });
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
  await page.route("**/api/v1/characters/*/contact-lists", (route) =>
    route.fulfill({
      json: {
        contactLists: [
          {
            source: "character",
            entries: [
              { targetKind: "character", targetId: 20, standing: -10 },
              { targetKind: "character", targetId: 21, standing: -5 },
              { targetKind: "character", targetId: 60, standing: -10 },
              { targetKind: "character", targetId: 70, standing: -10 },
            ],
          },
        ],
      },
    }),
  );
  const jita = report(30000142, side(10, [25, 26], 90), side(20, [27, 25], 150));
  const fleet = report(30000145, side(30, Array<number>(12).fill(26), 6 * 60), nobody);
  let kills: SystemReportSpec[] = [jita, fleet];
  // Friends alone caught one in New Caldari (viewer's own corporation 98000001 -> friendly).
  const friends = side(40, [25, 25, 26], 6 * 60).pilots.map((pilot) => ({
    ...pilot,
    corporationId: 98000001,
    allianceId: 99000002,
  }));
  // A loss to NPCs alone would not be listed.
  const lossesBy = friends.slice(0, 1).map((pilot) => ({ ...pilot, characterId: 90 }));
  const caughtTime = ago(7 * 60);
  const caught: FileKillmail = {
    id: 1,
    sequence: 1,
    systemId: 30000145,
    occurredAt: caughtTime,
    publishedAt: caughtTime,
    addedAt: caughtTime,
    totalValue: 100_000_000,
    victim: {
      characterId: 70,
      corporationId: 98000002,
      allianceId: 99000001,
      shipTypeId: 639,
      shipGroupId: 27,
    },
    attackers: friends,
  };
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({
      json: latestFile(kills, { extraKills: [caught], lossesBy }),
    }),
  );

  const send = await mockUpdates(page, latestFile(kills, { extraKills: [caught] }).lastSequence);
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  const feed = page.getByRole("region", { name: "Recent reports" });
  const rows = feed.getByRole("button", { name: /^Show / });
  await expect(rows).toHaveText(["Jita", "New Caldari"]);
  await expect(feed).toContainText("0 jumps · 1:00");
  // Many who did it: three are named, the rest summed up by ship.
  await expect(feed).toContainText("+9 more: Rupture ×9");
  // A friend's loss is told too, as a loss rather than a kill.
  await expect(feed.locator('[data-standing="friendly"]')).toHaveText("Loss");
  await expect(feed.getByRole("combobox", { name: "Sort" })).toHaveValue("nearest");
  await expect(feed.getByRole("combobox", { name: "Distance" })).toHaveValue("10");

  // A system that was not in the answer before lights up.
  kills = [report(30000140, nobody, side(60, [27], 30)), jita, fleet];
  send(latestFile(kills, { lossesBy }), 30000140);
  await expect(rows).toHaveText(["Jita", "Maurasi", "New Caldari"]);
  await expect(feed.locator("li[data-fresh]")).toHaveCount(1);
  await expect
    .poll(() =>
      feed
        .locator("img")
        .evaluateAll((imgs) => imgs.every((img) => (img as HTMLImageElement).complete)),
    )
    .toBe(true);
  await expect(page).toHaveScreenshot("report-feed.png", { fullPage: true });
  await expectLightScreenshot(page, "report-feed-light.png", { fullPage: true });

  // The line of friends opens to their rows by keyboard, without taking the map along.
  const line = feed.getByRole("button", { name: /by 3 friends/ });
  const card = feed.locator("li", { has: page.getByRole("button", { name: "Show New Caldari" }) });
  await line.scrollIntoViewIfNeeded();
  await expect(card).toHaveScreenshot("report-feed-friends.png");
  await line.focus();
  const view = await map.locator("g").first().getAttribute("transform");
  await page.keyboard.press("Enter");
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await expect(feed).toContainText("Pilot 42 [FRND]");
  await expect(map.locator("g").first()).toHaveAttribute("transform", view ?? "");
  await page.keyboard.press("Space");
  await expect(feed).not.toContainText("Pilot 42");

  await feed.getByRole("combobox", { name: "Source" }).selectOption("intel");
  await expect(feed).toContainText("No reports match the filters.");
  await feed.getByRole("combobox", { name: "Source" }).selectOption("all");
  await feed.getByRole("combobox", { name: "Sort" }).selectOption("newest");
  await expect(rows.first()).toHaveText("Maurasi");

  // The choices are there again on the next visit.
  await page.reload();
  await expect(feed.getByRole("combobox", { name: "Sort" })).toHaveValue("newest");
  await expect(rows.first()).toHaveText("Maurasi");

  // A click anywhere on a row takes the map there, and the feed stays.
  await feed.getByText("0 jumps · 1:00").click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(feed).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected system" })).toContainText("Jita");
  // The filters are as they were left.
  await expect(feed.getByRole("combobox", { name: "Sort" })).toHaveValue("newest");

  // At the narrowest panel nothing sticks out sideways.
  await page.getByRole("separator", { name: "Resize the information panel" }).focus();
  await page.keyboard.press("End");
  await expect
    .poll(async () => (await page.getByRole("complementary").boundingBox())?.width)
    .toBeLessThanOrEqual(300);
  expect(
    await feed.evaluate((el) => (el.parentElement?.scrollWidth ?? 0) - el.clientWidth),
  ).toBeLessThanOrEqual(0);
  await page.mouse.move(0, 0);
  // The highlight expires even when the socket is quiet.
  await page.clock.runFor(11_000);
  await expect(feed.locator("li[data-fresh]")).toHaveCount(0);
  await expect(page).toHaveScreenshot("report-feed-min-width.png", { fullPage: true });

  // Let the map receive both reports before the location needed for the saved distance limit.
  await feed.getByRole("combobox", { name: "Distance" }).selectOption("1");
  const amarr = report(30002187, nobody, side(80, [27], 30));
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({ json: latestFile([jita, amarr], { lossesBy }) }),
  );
  let release = () => {};
  const location = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/characters/*/location", async (route) => {
    await location;
    await route.fallback();
  });
  await page.reload();
  await expect(map.locator('[data-system="30000142"]')).toHaveCount(1);
  await expect(rows).toHaveCount(0);
  await expect(feed).toHaveScreenshot("report-feed-awaiting-location.png");
  release();
  await expect(rows).toHaveText(["Jita"]);
  await expect(feed).toContainText("Showing 1 of 2");
});

// The feed's own window (ADR 0016). Playwright never delivers what a new window loads while any
// route is set, so its pictures stay empty here (they load in a browser) and are masked.
for (const kind of ["Picture-in-Picture", "popup"] as const) {
  test(`the feed moves to its own window and back: ${kind} (server mocked)`, async ({ page }) => {
    // The ages count up: they are held still, at the time of the answers.
    await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
    const send = await mockUpdates(page, 0);
    if (kind === "popup") {
      // As in a browser without Document Picture-in-Picture.
      await page.addInitScript(() => {
        Object.defineProperty(window, "documentPictureInPicture", { value: undefined });
      });
    }
    let kills: SystemReportSpec[] = [];
    await page.route("**/killmails/v1/latest.json", (route) =>
      route.fulfill({
        json: latestFile(kills),
      }),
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
    const here = page.getByRole("region", { name: "Recent reports" });
    await expect(here).toContainText("No reports in the last 10 minutes.");

    const opened = page.context().waitForEvent("page");
    await here.getByRole("button", { name: "Open the feed in its own window" }).click();
    const own = await opened;
    const feed = own.getByRole("region", { name: "Recent reports" });
    await expect(feed).toContainText("No reports in the last 10 minutes.");
    await expect(here).toBeHidden();
    await expect(page.getByText("The feed is in its own window.")).toBeVisible();
    await expect(own).toHaveTitle("Reports – Intel Deck");
    // The theme is there, and no quirks mode.
    await expect(own.locator("html")).toHaveCSS("background-color", "rgb(15, 20, 25)");
    expect(await own.evaluate(() => document.compatMode)).toBe("CSS1Compat");

    // The tab goes behind the game: the open window still gets news.
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    kills = [report(30000142, side(10, [25], 90), nobody)];
    send(latestFile(kills), 30000142);
    await expect(feed).toContainText("Jita", { timeout: 20_000 });
    kills = [report(30000145, side(30, [26], 30), nobody), ...kills];
    send(latestFile(kills), 30000145);
    await expect(feed).toContainText("New Caldari", { timeout: 20_000 });
    if (kind === "Picture-in-Picture") {
      await own.setViewportSize({ width: 360, height: 640 });
      await expect(feed.locator("li[data-fresh]")).toHaveCount(0, { timeout: 20_000 });
      await expect(own).toHaveScreenshot("report-feed-window.png", { mask: [own.locator("img")] });
    }

    // A row takes the main map there.
    await feed.getByRole("button", { name: "Show Jita on the map" }).click();
    await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);

    await own.close();
    await expect(here).toContainText("New Caldari");
    await expect(page.getByText("The feed is in its own window.")).toBeHidden();
  });
}

test("lists each attacker of a system once above its kills", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Expected the isolated local E2E origin");
  const origin = new URL(baseURL).origin;
  await page
    .context()
    .route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
  await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");

  const attacker = (id: number) => ({
    characterId: id,
    corporationId: 98000002,
    allianceId: 99000001,
    ...(id === 6 ? { shipTypeId: 22456, shipGroupId: 541 } : { shipTypeId: 629, shipGroupId: 26 }),
  });
  const kill = (id: number, seconds: number, ids: readonly number[]): FileKillmail => ({
    id,
    sequence: id,
    systemId: 30000142,
    occurredAt: ago(seconds),
    publishedAt: ago(seconds),
    addedAt: ago(seconds),
    totalValue: 10_000_000,
    victim: { ...attacker(80 + id), shipTypeId: 587, shipGroupId: 25 },
    attackers: ids.map(attacker),
  });
  const extraKills = [
    kill(1, 120, [1, 2, 3, 4, 5, 6]),
    kill(2, 60, [6, 1, 2, 3, 4, 5]),
    kill(3, 180, [1, 2, 3, 4, 5, 7]),
  ];
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({ json: latestFile([], { extraKills }) }),
  );
  await page.goto("/");
  const feed = page.getByRole("region", { name: "Recent reports" });

  for (const name of ["Pilot 81", "Pilot 82", "Pilot 83"]) {
    await expect(feed.getByText(name, { exact: true })).toBeVisible();
  }
  // Seven of them in all, those of the newest kill first.
  for (const name of ["Pilot 6", "Pilot 1", "Pilot 2"]) {
    await expect(feed.getByText(name, { exact: true })).toHaveCount(1);
  }
  await expect(feed.getByText("+4 more: Rupture ×4", { exact: true })).toHaveCount(1);

  // Where the list is wide, the pilots line up, those of the kills too, whatever the ship.
  await page.setViewportSize({ width: 600, height: 900 });
  const left = async (name: string) =>
    Math.round((await feed.getByText(name, { exact: true }).boundingBox())?.x ?? 0);
  await expect.poll(async () => (await left("Pilot 6")) - (await left("Pilot 1"))).toBe(0);
  expect(await left("Pilot 82")).toBe(await left("Pilot 1"));
  await expect(feed.locator("li").first()).toHaveScreenshot("report-feed-wide.png");
});
