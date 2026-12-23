import { expect, test } from "./support/browser.fixture";
import { expectSameScale, onScreen } from "./support/map-geometry";
import { openSearch } from "./support/system-search";

test("the dock below the map sums up the selected system and lists its kills (server mocked)", async ({
  page,
}) => {
  const observedAt = "2026-12-12T12:00:00.000Z";
  await page.clock.setFixedTime(observedAt);
  await page.route("**/data/activity.json", (route) =>
    route.fulfill({
      json: {
        formatVersion: 1,
        systemActivities: [
          {
            systemId: 30000142,
            shipJumps: 2481,
            shipKills: 12,
            podKills: 5,
            npcKills: 134,
          },
        ],
      },
    }),
  );
  const participant = (
    characterId: number | null,
    shipTypeId: number,
    allianceId: number | null = null,
  ) => ({
    characterId,
    corporationId: 98000001,
    allianceId,
    shipTypeId,
    shipGroupId: shipTypeId === 670 ? 29 : 25,
  });
  const kill = (
    id: number,
    minutesAgo: number,
    ship: number,
    character: number | null,
    alliance: number | null,
    attackers: number,
    totalValue: number,
  ) => ({
    id,
    sequence: id,
    systemId: 30000142,
    occurredAt: new Date(Date.parse(observedAt) - minutesAgo * 60_000).toISOString(),
    totalValue,
    victim: participant(character, ship, alliance),
    attackers: Array.from({ length: attackers }, (_, i) => participant(1000 + i, 587)),
  });
  await page.route("**/data/sovereignty.json", (route) =>
    route.fulfill({
      json: {
        formatVersion: 1,
        sovereignties: [
          { systemId: 30000142, allianceId: 99000001, corporationId: null, factionId: null },
        ],
      },
    }),
  );
  await page.route("**/api/v1/alliances?*", (route) =>
    route.fulfill({
      json: { alliances: [{ id: 99000001, name: "Example Alliance", ticker: "EXAL" }] },
    }),
  );
  // Plain squares for CCP's pictures: ships one colour, faces another.
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${route.request().url().includes("/characters/") ? "#c08a5f" : "#5fa8d3"}"/></svg>`,
    }),
  );
  let failing = false;
  await page.route("**/killmails/v1/systems/*/history.json", (route) =>
    failing
      ? route.fulfill({ status: 503 })
      : route.fulfill({
          json: {
            v: 1,
            systemId: Number(new URL(route.request().url()).pathname.split("/")[4]),
            names: {},
            tickers: {},
            killmails: [],
          },
        }),
  );
  let wideTicker = false;
  await page.route("**/killmails/v1/latest.json", (route) =>
    failing
      ? route.fulfill({ status: 503 })
      : route.fulfill({
          json: {
            v: 1,
            generatedAt: observedAt,
            lastSequence: 0,
            coverage: {
              since: "2026-12-01T00:00:00.000Z",
              collectingSince: "2026-12-01T00:00:00.000Z",
              caughtUp: true,
              gaps: [],
            },
            names: {
              "670": "Capsule",
              "648": "Tayra",
              "9001": "Mobile Tractor Unit",
              "9002": "Federation Navy Comet",
              "587": "Rifter",
              "140000004": "Pilot Beta",
              "140000003": "Pilot Alpha",
              "140000001": "A Pilot With A Rather Long Name",
              "98000001": "Example Corporation",
              "99000001": "Example Alliance",
              "99000002": "An Alliance With An Even Longer Name",
            },
            tickers: {
              "98000001": wideTicker ? "WWWWW" : "EXCO",
              "99000001": "EXAL",
              "99000002": "EXAL",
            },
            killmails: [
              kill(140000004, 7, 670, 140000004, null, 1, 10000),
              kill(140000003, 9, 648, 140000003, null, 14, 1840000000),
              kill(140000005, 8, 670, 140000003, null, 14, 12000000),
              kill(140000002, 190, 9001, null, 99000001, 2, 12500000),
              kill(140000001, 3000, 9002, 140000001, 99000002, 3, 96300000),
            ],
          },
        }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);

  const selected = page.getByRole("region", { name: "Selected system" });
  await expect(selected).toContainText("The Forge");
  await expect(selected).toContainText("Sovereignty: neutral · Example Alliance [EXAL]");
  await expect(selected).toContainText("2,481");
  await expect(selected.getByRole("link", { name: /^Jita on Dotlan/ })).toHaveAttribute(
    "href",
    "https://evemaps.dotlan.net/system/Jita",
  );
  // One line per kill, about as high as its pictures.
  const rows = selected.getByRole("listitem");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText("1.8B");
  await expect(rows.nth(1)).toContainText("8m");
  const oneLine = async () => {
    for (const row of await rows.all()) expect((await row.boundingBox())?.height).toBeLessThan(40);
  };
  await oneLine();
  await expect(selected.getByRole("link", { name: /^Killmails of Tayra/ })).toHaveAttribute(
    "href",
    "https://zkillboard.com/ship/648/",
  );
  // The dock is under the map, beside the panel, and leaves the map most of the height.
  const height = async () => Math.round((await map.boundingBox())?.height ?? 0);
  const mapBox = await map.boundingBox();
  const dockBox = await selected.boundingBox();
  if (mapBox === null || dockBox === null) throw new Error("the map or the dock is not drawn");
  expect(dockBox.y).toBeGreaterThan(mapBox.y + mapBox.height);
  expect(dockBox.y + dockBox.height).toBe(720);
  expect(mapBox.height).toBeGreaterThan(380);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("system-dock.png", { fullPage: true });

  // The separator between the map and the dock moves by dragging and by keys, and the height is
  // remembered over a reload.
  const dockSeparator = page.getByRole("separator", { name: "Resize the system dock" });
  await expect(dockSeparator).toHaveAttribute("aria-orientation", "horizontal");
  const full = await height();
  const docked = await onScreen(map);
  const handle = await dockSeparator.boundingBox();
  if (handle === null) throw new Error("the separator is not drawn");
  const gripX = handle.x + handle.width / 2;
  const gripY = handle.y + handle.height / 2;
  await page.mouse.move(gripX, gripY);
  await page.mouse.down();
  await page.mouse.move(gripX, gripY - 100, { steps: 6 });
  await page.mouse.up();
  await expect.poll(height).toBeLessThan(full - 90);
  await expectSameScale(map, docked);
  const shrunk = await height();
  await dockSeparator.focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(height).toBeGreaterThan(shrunk);
  await page.keyboard.press("End"); // the separator to the bottom: the smallest dock
  await expect.poll(async () => Math.round((await selected.boundingBox())?.height ?? 0)).toBe(120);
  // The kills scroll under the summary, which stays in sight.
  await rows.last().scrollIntoViewIfNeeded();
  await expect(selected.getByRole("heading", { name: /Jita/ })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home"); // to the top: the smallest map
  await expect.poll(height).toBe(240);
  await page.keyboard.press("ArrowDown");
  const kept = await height();
  await page.reload();
  await expect(map).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText("Pilot Alpha");
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  // The search glides there: the map is measured below, so wait until it has arrived.
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect.poll(height).toBe(kept);
  await dockSeparator.dblclick(); // back to the height it started with
  await expect.poll(height).toBe(full);

  // Closed, the map has the whole height again, and keeps its zoom and scale.
  const beforeClose = await onScreen(map);
  await selected.getByRole("button", { name: "Close the system dock" }).click();
  await expect(selected).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect.poll(height).toBe(720 - 57);
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expectSameScale(map, beforeClose);

  // At the narrowest map beside the panel, nothing sticks out sideways.
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await page.getByRole("separator", { name: "Resize the information panel" }).focus();
  await page.keyboard.press("Home");
  await expect.poll(async () => (await selected.boundingBox())?.width).toBeLessThanOrEqual(420);
  const fits = () =>
    selected.evaluate((section) =>
      [section, ...section.querySelectorAll("div")].every(
        (box) => box.scrollWidth <= box.clientWidth,
      ),
    );
  expect(await fits()).toBe(true);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("system-dock-min-width.png", { fullPage: true });

  // In a narrow window the dock is still under the map, above the panel.
  await page.setViewportSize({ width: 600, height: 900 });
  await page.reload();
  await expect(map).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText("Pilot Alpha");
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(dockSeparator).toHaveAttribute("aria-orientation", "horizontal");
  expect(await fits()).toBe(true);
  expect(await height()).toBeGreaterThanOrEqual(240);
  const dockBelow = await selected.boundingBox();
  const panelBelow = await page.getByRole("complementary").boundingBox();
  if (dockBelow === null || panelBelow === null) throw new Error("a pane is not drawn");
  expect(panelBelow.y).toBeGreaterThan(dockBelow.y + dockBelow.height);
  await expect(selected.getByRole("link", { name: /^Killmails of Pilot Alpha/ })).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("system-dock-narrow.png", { fullPage: true });

  // At a phone's width the pilot's name and the pod's value go, so that the ship's can be read. The
  // ticker stays.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(selected.getByText("Pilot Alpha", { exact: true })).toBeHidden();
  const ticker = rows.nth(1).getByText("[EXCO]");
  await expect(ticker).toBeVisible();
  expect(await ticker.evaluate((tag) => tag.scrollWidth <= tag.clientWidth)).toBe(true);
  await expect(selected.getByRole("link", { name: /^Killmails of Pilot Alpha/ })).toBeVisible();
  // The attackers have a line of their own, below the kill.
  const attackersBelow = await rows
    .nth(1)
    .getByRole("button", { name: /^Attackers/ })
    .boundingBox();
  const shipAbove = await rows.nth(1).getByRole("link", { name: /Tayra/ }).boundingBox();
  if (attackersBelow === null || shipAbove === null) throw new Error("a kill is not drawn");
  expect(attackersBelow.y).toBeGreaterThanOrEqual(shipAbove.y + shipAbove.height);
  expect(await fits()).toBe(true);
  await expect(page).toHaveScreenshot("system-dock-phone.png", { fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });

  // Wide letters can make even a five-character ticker wider than the usual slot.
  wideTicker = true;
  await page.reload();
  await expect(map).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  const wideRow = rows.nth(1);
  const wideTag = wideRow.getByRole("link", { name: /Example Corporation/ });
  await expect(wideTag).toHaveText("[WWWWW]");
  const value = wideRow.getByText("1.8B");
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const textRight = await wideTag.evaluate((tag) => {
      const text = document.createRange();
      text.selectNodeContents(tag);
      return text.getBoundingClientRect().right;
    });
    const next = await value.boundingBox();
    if (next === null) throw new Error("The value is not drawn");
    expect(textRight).toBeLessThanOrEqual(next.x);
    expect(await wideTag.evaluate((tag) => tag.scrollWidth <= tag.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Another system, whose kills cannot be read.
  failing = true;
  await (await openSearch(page)).fill("Perimeter");
  await page.getByRole("button", { name: /^Perimeter/ }).click();
  await expect(selected.getByRole("alert")).toHaveText("Could not load kills.");
  await expect(selected.getByRole("listitem")).toHaveCount(0);
});

// A lower map cuts the top and bottom off rather than drawing smaller, so it pans to keep the
// selected system in sight.
for (const edge of ["top", "bottom"] as const) {
  test(`a system clicked near the ${edge} of a tall map stays in sight when the dock opens (server mocked)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 960, height: 1040 });
    await page.goto("/");
    const map = page.getByRole("img", { name: "Universe map" });
    await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
    await (await openSearch(page)).fill("Jita");
    await page.getByRole("button", { name: /^Jita/ }).click();
    const layer = map.locator("g").first();
    await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
    await page.getByRole("button", { name: "Close the system dock" }).click();
    const whole = await map.boundingBox();
    if (whole === null) throw new Error("the map is not drawn");

    // Drag Jita (in the middle) to near the edge, and click it there.
    const x = whole.x + whole.width / 2;
    const y = whole.y + whole.height / 2;
    const at = edge === "top" ? whole.y + 60 : whole.y + whole.height - 60;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, at, { steps: 10 });
    await page.waitForTimeout(150); // held still, so the map does not coast
    await page.mouse.up();
    const ring = map.getByTestId("selected-ring").locator("circle");
    const dragged = await ring.boundingBox();
    if (dragged === null) throw new Error("Jita has no ring");
    await page.mouse.click(dragged.x + dragged.width / 2, dragged.y + dragged.height / 2);

    const dock = page.getByRole("region", { name: "Selected system" });
    await expect(dock).toContainText("Jita");
    const inside = async () => {
      const frame = await map.boundingBox();
      const box = await ring.boundingBox();
      if (frame === null || box === null) return false;
      return (
        box.x >= frame.x &&
        box.x + box.width <= frame.x + frame.width &&
        box.y >= frame.y &&
        box.y + box.height <= frame.y + frame.height
      );
    };
    await expect.poll(inside).toBe(true);

    // And when the dock is made as tall as it goes.
    await page.getByRole("separator", { name: "Resize the system dock" }).focus();
    await page.keyboard.press("Home");
    await expect.poll(async () => (await map.boundingBox())?.height).toBe(240);
    await expect.poll(inside).toBe(true);
  });
}

test("the dock says when the kill list may be incomplete (server mocked)", async ({ page }) => {
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({
      json: {
        v: 1,
        generatedAt: "2026-12-12T12:00:00.000Z",
        lastSequence: 0,
        names: {},
        tickers: {},
        killmails: [],
        coverage: {
          since: "2026-12-12T11:00:00.000Z",
          collectingSince: "2026-12-12T11:00:00.000Z",
          caughtUp: false,
          gaps: [],
        },
      },
    }),
  );
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();

  const selected = page.getByRole("region", { name: "Selected system" });
  await expect(selected.getByRole("status")).toContainText("newest kills may be missing");
  await expect(selected).toContainText("No recent kills.");
  await expect(selected).toHaveScreenshot("system-dock-missing.png");
});

test("the dock says when a refresh of the kills fails (server mocked)", async ({ page }) => {
  await page.clock.install();
  let disconnect: () => Promise<void> = () => Promise.resolve();
  await page.routeWebSocket(/ws:\/\/localhost:\d+\//, (socket) => {
    disconnect = () => socket.close();
  });
  let failing = false;
  await page.route("**/killmails/v1/latest.json", (route) =>
    failing
      ? route.fulfill({ status: 503 })
      : route.fulfill({
          json: {
            v: 1,
            generatedAt: "2026-12-12T12:00:00.000Z",
            lastSequence: 0,
            names: {},
            tickers: {},
            killmails: [],
            coverage: {
              since: "2026-12-12T11:00:00.000Z",
              collectingSince: "2026-12-12T11:00:00.000Z",
              caughtUp: true,
              gaps: [],
            },
          },
        }),
  );
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  const selected = page.getByRole("region", { name: "Selected system" });
  await expect(selected).toContainText("No recent kills.");

  failing = true;
  await disconnect();
  await page.clock.runFor(70_000);
  await expect(selected.getByRole("alert")).toHaveText("Could not refresh, showing older data.");
  await expect(selected).toHaveScreenshot("system-dock-stale.png");
});
