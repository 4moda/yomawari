import { expect, test } from "./support/browser.fixture";
import { ago, latestFile, nobody, observedAt, report, side } from "./support/recent-kills";
import { openSearch } from "./support/system-search";

test("the intel channels' new log lines are sent, also after a reload (server mocked)", async ({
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
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({ json: { systemId: 30000142 } }),
  );
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  let stored: object = {
    intelChannels: [],
    watchRange: 2,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
  };
  await page.route("**/api/v1/characters/*/settings", (route) => {
    if (route.request().method() === "PUT") stored = route.request().postDataJSON() as object;
    return route.fulfill({ json: stored });
  });
  const sent: { channel: string; text: string }[] = [];
  await page.route("**/api/ingest/events", (route) => {
    const { events } = route.request().postDataJSON() as { events: typeof sent };
    sent.push(...events.map(({ channel, text }) => ({ channel, text })));
    return route.fulfill({ json: { accepted: events.length, duplicates: 0, ignored: 0 } });
  });
  // The folder picker cannot be driven, so it gives a folder of the page's private file system:
  // a real handle, which IndexedDB keeps and which is read like any other.
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("Chatlogs", { create: true }),
    });
  });

  /** Appends made-up lines to a log as the game writes one: UTF-16LE, a mark before each line. */
  const write = (channel: string, texts: string[]) =>
    page.evaluate(
      async ([channelName, lines]) => {
        const now = new Date().toISOString();
        const time = `${now.slice(0, 10).replaceAll("-", ".")} ${now.slice(11, 19)}`;
        const day = now.slice(0, 10).replaceAll("-", "");
        const folder = await (
          await navigator.storage.getDirectory()
        ).getDirectoryHandle("Chatlogs", { create: true });
        const file = await folder.getFileHandle(`${channelName}_${day}_000000_91000001.txt`, {
          create: true,
        });
        const { size } = await file.getFile();
        const header = size === 0 ? `\uFEFF\r\n  Channel Name:    ${channelName}\r\n\r\n` : "";
        const text = header + lines.map((line) => `\uFEFF[ ${time} ] Scout > ${line}\r\n`).join("");
        const bytes = Uint16Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
        const writable = await file.createWritable({ keepExistingData: true });
        await writable.write({ type: "write", position: size, data: bytes });
        await writable.close();
      },
      [channel, texts] as const,
    );

  await page.goto("/#/settings");
  await write("North Intel", ["made up one"]);
  await write("Corp", ["not for the server"]);
  await write("Local", ["never read"]);
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByText("Folder: Chatlogs")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Corp" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Local" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add North Intel" }).click();
  await page.getByRole("button", { name: "Save settings" }).click();

  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.getByText("Intel logs: watching North Intel")).toBeVisible();
  await expect(dialog.getByText("1 line sent")).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-intel-logs.png");

  // On the map too, and only what was added.
  await dialog.getByRole("button", { name: "Close settings" }).click();
  await write("North Intel", ["made up two"]);
  await expect(page.getByRole("banner")).toContainText("2 lines sent", { timeout: 10_000 });
  expect(sent).toEqual([
    { channel: "North Intel", text: "made up one" },
    { channel: "North Intel", text: "made up two" },
  ]);

  // A reload resumes without a click, and fills in the last minutes again.
  await page.reload();
  await expect(page.getByRole("banner")).toContainText("Intel logs: watching 1 channel");
  await expect(page.getByRole("banner")).toContainText("2 lines sent");

  // Keep the resume snapshot independent of the browser's audio permission.
  stored = { ...stored, alertSound: false };

  // As after a browser restart without "Allow on every visit": one button.
  await page.addInitScript(() => {
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: () => Promise.resolve("prompt"),
      requestPermission: () => Promise.resolve("granted"),
    });
  });
  await page.reload();
  const resume = page.getByRole("button", { name: "Resume reading intel logs" });
  await expect(resume).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Some Pilot");
  await page.mouse.move(0, 0);
  await expect(page.getByRole("banner")).toHaveScreenshot("header-intel-resume.png");
  await resume.click();
  await expect(page.getByRole("banner")).toContainText("2 lines sent");
});

test("intel reports are shown with the kills, on the map and in the feed (server mocked)", async ({
  page,
}) => {
  // The ages count up: they are held still, at the time of the answers.
  await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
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
    route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "down" } } }),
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
  const pilot = (characterId: number, friendly = false) => ({
    characterId,
    name: `Pilot ${String(characterId)}`,
    corporationId: 98000001,
    corporationName: "Some Corporation",
    allianceId: 99000001,
    allianceName: "Some Alliance",
    ticker: "SOMEA",
    friendly,
  });
  const line = (systemId: number, seconds: number, said: object) => ({
    systemId,
    gateSystemId: null,
    reportedAt: ago(seconds),
    status: "sighting",
    pilots: [],
    ships: [],
    count: null,
    notes: [],
    ...said,
  });
  const sabre = { shipTypeId: 22456, shipGroupId: 541, shipName: "Sabre", count: 1 };
  await page.route("**/api/intel/reports?*", (route) =>
    route.fulfill({
      json: {
        personalized: true,
        observedAt,
        reports: [
          // Jita: two named (one of them moved on from a kill in Perimeter), a ship and one more.
          line(30000142, 60, { pilots: [pilot(1), pilot(30)], ships: [sabre], count: 1 }),
          // New Caldari: seen by nobody now.
          line(30000145, 120, { status: "notVisible" }),
          // Maurasi: a friend, who is no enemy.
          line(30000140, 30, { pilots: [pilot(2, true)] }),
          // Niyabainen: cleared.
          line(30000143, 45, { status: "clear" }),
        ],
      },
    }),
  );
  await page.route("**/api/v1/characters/*/contact-lists", (route) =>
    route.fulfill({
      json: {
        contactLists: [
          {
            source: "character",
            entries: [
              { targetKind: "character", targetId: 70, standing: -10 },
              { targetKind: "character", targetId: 50, standing: -10 },
            ],
          },
        ],
      },
    }),
  );
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({
      json: latestFile([
        report(30000144, side(30, [25, 26], 5 * 60), nobody),
        // Jita: a kill as well, so that one card has both.
        report(30000142, side(60, [25, 26], 3 * 60), side(70, [27], 3 * 60)),
        // Cleared by intel: only the loss stays.
        report(30000143, side(40, [27], 4 * 60), side(50, [25], 4 * 60)),
      ]),
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  const feed = page.getByRole("region", { name: "Recent reports" });
  await expect(feed.getByRole("button", { name: /^Show / })).toHaveText([
    "Jita",
    "Niyabainen",
    "New Caldari",
    "Perimeter",
  ]);
  // Sightings, not kills.
  await expect(
    feed.getByRole("list", { name: "Intel sighting of 3 pilots, not a kill" }),
  ).toBeVisible();
  await expect(feed.getByRole("list", { name: "Intel sighting, not a kill" })).toBeVisible();
  await expect(feed).toContainText("Number unknown");
  await expect(feed).not.toContainText("Pilot 2");

  // One card with a kill and intel: every pilot's name starts at the same place, and so does
  // every ship's.
  const jita = feed.getByRole("listitem").filter({ hasText: "Pilot 70" }).first();
  for (const name of [/^Killmails of Pilot \d+/, /^Killmails of (Rifter|Rupture|Tempest|Sabre)/]) {
    const starts = await jita
      .getByRole("link", { name })
      .evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().x)));
    expect(starts.length).toBeGreaterThan(2);
    expect(new Set(starts).size).toBe(1);
  }
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("list", { name: "Matching systems" }).getByRole("button").first().click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByText("3 pilots \u00b7 1:00")).toBeVisible();
  await expect(map.getByText("intel \u00b7 2:00 \u00b7 nv")).toBeVisible();
  await expect
    .poll(() =>
      feed
        .locator("img")
        .evaluateAll((imgs) => imgs.every((img) => (img as HTMLImageElement).complete)),
    )
    .toBe(true);
  await expect(page).toHaveScreenshot("universe-map-intel.png", { fullPage: true });

  await page.mouse.move(0, 0);
  await expect
    .poll(() =>
      feed
        .locator("img")
        .evaluateAll((imgs) => imgs.every((img) => (img as HTMLImageElement).complete)),
    )
    .toBe(true);
  await expect(page).toHaveScreenshot("report-feed-intel.png", { fullPage: true });
  await feed.getByRole("combobox", { name: "Source" }).selectOption("intel");
  await expect(feed).toContainText("Showing 2 of 4");
});
