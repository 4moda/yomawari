import { expect, mockEventStream, test } from "./support/browser.fixture";
import { ago, latestFile, nobody, report, side } from "./support/recent-kills";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";
import { openSearch } from "./support/system-search";

test("shows the previous explicit Intel hull as context, not as a current ship", async ({
  page,
  baseURL,
}) => {
  const requests = { sessions: 0, profile: 0, contacts: 0 };
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/sessions/current") requests.sessions++;
    if (path === "/api/v1/characters/91000001") requests.profile++;
    if (path === "/api/v1/characters/91000001/contact-lists") requests.contacts++;
  });
  // Three successive observations are separated by the normal 10-second Intel poll.
  test.setTimeout(50_000);
  if (!baseURL) throw new Error("Expected the isolated browser origin");
  const origin = new URL(baseURL).origin;
  await page
    .context()
    .route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
  await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({
      json: {
        loginAvailable: true,
        eventStream: mockEventStream,
        session: {
          characterId: 91000001,
          characterName: "Fixture Pilot",
          scopes: [],
          createdAt: "2026-12-08T12:00:00.000Z",
          expiresAt: "2027-01-01T12:00:00.000Z",
        },
      },
    }),
  );
  await page.route("**/api/v1/characters/91000001", (route) =>
    route.fulfill({ json: { corporationId: 98000001, allianceId: null } }),
  );
  await page.route("**/api/v1/characters/91000001/contact-lists", (route) =>
    route.fulfill({ json: { contactLists: [] } }),
  );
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
  await page.route("**/api/v1/characters?*", (route) =>
    route.fulfill({
      json: {
        pilotProfiles: [
          { characterId: 30, name: "Pilot 30", corporationId: 98000002, allianceId: null },
        ],
      },
    }),
  );
  await useSyntheticLogFolder(page);
  await page.goto("/#/settings");
  await appendIntelLog(page, "North Intel", [{ text: "Jita Pilot 30 Sabre", time: ago(120) }]);
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByRole("dialog").getByText("1 line read", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close settings" }).click();
  const feed = page.getByRole("region", { name: "Recent reports" });
  await expect(feed.getByRole("link", { name: "Killmails of Sabre" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(feed.getByText(/Estimated/)).toHaveCount(0);
  const warmRequests = { ...requests };

  await appendIntelLog(page, "North Intel", [{ text: "Perimeter Pilot 30 +2", time: ago(40) }]);
  const row = feed
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Show Perimeter on the map" }) })
    .first();
  await expect(row.getByText("Estimated Sabre")).toBeVisible({ timeout: 20_000 });
  await expect(row.getByText("(Jita, 2:00 ago)")).toBeVisible();
  await expect(
    row.getByTitle("Estimated Sabre · previously sighted in Jita at 11:58 UTC"),
  ).toHaveCount(1);
  await expect(row.getByRole("link", { name: /Sabre/ })).toHaveCount(0);
  await expect(row.getByRole("link", { name: "Killmails of Pilot 30" })).toHaveAttribute(
    "href",
    "https://zkillboard.com/character/30/",
  );
  await expect(row.getByText("+2 more")).toBeVisible();

  await appendIntelLog(page, "North Intel", [
    { text: "Perimeter Pilot 30 Loki", time: ago(10), speaker: "Another Synthetic Scout" },
  ]);
  await expect(row.getByRole("link", { name: "Killmails of Loki" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(row.getByText(/Estimated/)).toHaveCount(0);
  // New local reports still arrive; session and diplomacy checks are not needed on each report cycle.
  expect(requests.sessions).toBe(warmRequests.sessions);
  expect(requests.profile).toBe(warmRequests.profile);
  expect(requests.contacts).toBe(warmRequests.contacts);
});

test("shares standing between Feed and Intel without idle or warm reconnect reads", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-12-12T12:00:00.000Z") });
  let closeSocket: (() => Promise<void>) | undefined;
  let sockets = 0;
  await page.routeWebSocket(/ws:\/\/localhost:\d+\/\?v=1&ticket=/, (socket) => {
    sockets++;
    closeSocket = () => socket.close();
  });
  let currentCalls = 0;
  let standingResponses = 0;
  page.on("response", (response) => {
    if (response.ok() && new URL(response.url()).pathname.endsWith("/contact-lists"))
      standingResponses++;
  });
  let resumeHandshake: () => void = () => undefined;
  const reconnect = new Promise<void>((resolve) => {
    resumeHandshake = resolve;
  });
  await page.route("**/api/v1/sessions/current", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    currentCalls++;
    if (currentCalls > 1) await reconnect;
    await route.continue();
  });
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
  await page.route("**/api/v1/characters?*", (route) =>
    route.fulfill({
      json: {
        pilotProfiles: [
          { characterId: 30, name: "Synthetic Friend", corporationId: 98000001, allianceId: null },
          { characterId: 31, name: "Synthetic Enemy", corporationId: 98000002, allianceId: null },
        ],
      },
    }),
  );
  await useSyntheticLogFolder(page);
  await page.goto("/#/settings");
  await appendIntelLog(
    page,
    "North Intel",
    [
      { text: "Jita Synthetic Friend Sabre", time: ago(30) },
      { text: "Perimeter Synthetic Enemy Loki", time: ago(20) },
    ],
    90000001,
  );
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByRole("dialog").getByText("2 lines read", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close settings" }).click();

  const feed = page.getByRole("region", { name: "Recent reports" });
  const friend = feed.getByRole("link", { name: "Killmails of Synthetic Friend" });
  const enemy = feed.getByRole("link", { name: "Killmails of Synthetic Enemy" });
  await page.clock.fastForward(10_000);
  await expect(enemy).toBeVisible();
  await expect(friend).toHaveCount(0);
  expect(sockets).toBe(1);
  expect(currentCalls).toBe(1); // The initial login response includes the socket ticket.

  await expect.poll(() => standingResponses).toBe(1);
  for (let i = 0; i < 6; i++) {
    await page.clock.fastForward(60_000);
    await expect(enemy).toBeVisible();
  }
  await expect(friend).toHaveCount(0);
  expect(standingResponses).toBe(1);
  expect(currentCalls).toBe(1); // No polling even past the previous cadence and ticket expiry.

  if (!closeSocket) throw new Error("No socket to disconnect");
  try {
    await closeSocket();
    await expect(friend).toBeVisible();
    await expect(enemy).toBeVisible(); // The browser-local reports remain accessible.
    await page.clock.fastForward(1_000);
    await expect.poll(() => currentCalls).toBe(2);
  } finally {
    resumeHandshake();
  }
  await expect.poll(() => sockets).toBe(2);
  await expect(friend).toHaveCount(0);
  await expect(enemy).toBeVisible();
  expect(standingResponses).toBe(1);
  expect(currentCalls).toBe(2);
  // A continuously open socket beyond the 24h age does not silently start a fetch.
  await page.clock.fastForward(24 * 60 * 60_000);
  await expect(enemy).toHaveCount(0);
  expect(standingResponses).toBe(1);
  expect(currentCalls).toBe(2);

  // The next actual reconnect is a new demand, so only now are standings downloaded again.
  await closeSocket();
  await page.clock.fastForward(1_000);
  await expect.poll(() => sockets).toBe(3);
  await expect.poll(() => standingResponses).toBe(2);
  expect(currentCalls).toBe(3);
});

test("intel logs stay on this browser, also after a reload (server mocked)", async ({ page }) => {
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
    theme: "dark",
  };
  await page.route("**/api/v1/characters/*/settings", (route) => {
    if (route.request().method() === "PUT") stored = route.request().postDataJSON() as object;
    return route.fulfill({ json: stored });
  });
  const transmissions: string[] = [];
  page.on("request", (request) => {
    transmissions.push(`${request.url()} ${request.postData() ?? ""}`);
  });
  await useSyntheticLogFolder(page);
  const write = (channel: string, text: string) =>
    appendIntelLog(page, channel, [{ text, time: new Date().toISOString() }]);

  await page.goto("/#/settings");
  await write("North Intel", "made up one?");
  await appendIntelLog(page, "North Intel", [], 91000002);
  for (let i = 1; i <= 10; i += 1) {
    await write(`Noise ${String(i)}`, "not configured");
  }
  // No line: it is read from the moment it is added below, until it is removed.
  await appendIntelLog(page, "Corp", []);
  await write("Local", "never read");
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByText("Folder: Chatlogs")).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const input = dialog.getByRole("combobox", { name: "Add an intel channel" });
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
  await input.fill("noise");
  await expect(dialog.getByRole("option")).toHaveCount(8);
  await input.press("ArrowUp");
  const lastOption = dialog.getByRole("option").last();
  await expect(lastOption).toHaveAttribute("aria-selected", "true");
  await expect(lastOption).toBeInViewport();
  await input.press("Escape");
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(input).toHaveValue("noise");
  await input.fill("Local");
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
  await input.fill("cor");
  await dialog.getByRole("option", { name: "Corp", exact: true }).click();
  await dialog.getByRole("button", { name: "Remove Corp" }).click();
  await input.fill("Not in any log");
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByRole("button", { name: "Remove Not in any log" }).click();
  await input.fill("nOrTh");
  await expect(dialog.getByRole("option", { name: "North Intel" })).toHaveCount(1);
  await input.press("ArrowDown");
  await input.press("Enter");
  await input.fill("north");
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
  await input.fill("");

  await expect(dialog.getByText("Intel logs: watching North Intel")).toBeVisible();
  await expect(dialog.getByText("1 line read")).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-intel-logs.png");

  // Only what was added.
  await write("North Intel", "made up two?");
  await expect(dialog.getByText("2 lines read")).toBeVisible({ timeout: 10_000 });
  expect(transmissions.join("\n")).not.toMatch(/api\/ingest\/events|made(?:%20|\+| )up|Scout/i);

  // A problem marks the header's settings icon, and a bubble in the settings says what to do.
  await appendIntelLog(page, "North Intel", [
    {
      text: "Jita Made Up Late Sabre",
      time: await page.evaluate(() => new Date(Date.now() - 2 * 3_600_000).toISOString()),
    },
  ]);
  await expect(dialog.getByText("New lines look too old. Check your PC's clock.")).toBeVisible({
    timeout: 10_000,
  });
  await expect(dialog).toHaveScreenshot("settings-intel-problem.png");

  // A reload resumes without a click, and fills in the last minutes again.
  await page.reload();
  await expect(dialog.getByText("Intel logs: watching North Intel")).toBeVisible();
  await expect(dialog.getByText("2 lines read")).toBeVisible();
  expect(transmissions.join("\n")).not.toMatch(/api\/ingest\/events|made(?:%20|\+| )up|Scout/i);

  // Keep the resume snapshot independent of the browser's audio permission.
  stored = { ...stored, alertSound: false };

  // As after a browser restart without "Allow on every visit": one button.
  await page.addInitScript(() => {
    let granted = false;
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: () => Promise.resolve(granted ? "granted" : "prompt"),
      requestPermission: () => {
        granted = true;
        return Promise.resolve("granted");
      },
    });
  });
  await dialog.getByRole("button", { name: "Close settings" }).click();
  await page.reload();
  const resume = page.getByRole("button", { name: "Resume reading" });
  await expect(resume).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Some Pilot");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("header-intel-resume.png", {
    clip: { x: 640, y: 0, width: 640, height: 240 },
  });
  await resume.click();
  await expect(resume).toHaveCount(0);
  await page.getByRole("banner").getByRole("link", { name: "Settings" }).click();
  await expect(dialog.getByText("2 lines read")).toBeVisible();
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
  await useSyntheticLogFolder(page);
  await page.route("**/api/v1/characters/*/settings", (route) =>
    route.fulfill({
      json: {
        intelChannels: ["North Intel"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 30,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    }),
  );
  const pilotProfiles = [1, 2, 30].map((characterId) => ({
    characterId,
    name: `Pilot ${String(characterId)}`,
    corporationId: characterId === 2 ? 98000001 : 98000002,
    allianceId: null,
  }));
  const lookups: string[][] = [];
  await page.route("**/api/v1/characters?*", (route) => {
    const request = route.request();
    const query = new URL(request.url()).searchParams;
    expect(request.method()).toBe("GET");
    expect(request.postData()).toBeNull();
    expect([...query.keys()].every((key) => key === "name")).toBe(true);
    const names = query.getAll("name");
    lookups.push(names);
    expect(names.length).toBeLessThanOrEqual(50);
    expect(names).toEqual(
      names.filter((name) => ["Caldari", "Pilot", "Pilot 1", "Pilot 2", "Pilot 30"].includes(name)),
    );
    return route.fulfill({
      json: { pilotProfiles: pilotProfiles.filter((pilot) => names.includes(pilot.name)) },
    });
  });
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

  await page.goto("/#/settings");
  await appendIntelLog(page, "North Intel", [
    { text: "New Caldari nv ess", time: ago(12 * 60) },
    { text: "Jita  Pilot 1  Perimeter gate", time: ago(61) },
    { text: "Pilot 30  Sabre +1", time: ago(60) },
    { text: "Niyabainen clr", time: ago(45) },
    { text: "Maurasi  Pilot 2", time: ago(30) },
  ]);
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByRole("dialog").getByText("5 lines read", { exact: true })).toBeVisible();
  expect(lookups.flat()).toEqual(expect.arrayContaining(["Pilot 1", "Pilot 2", "Pilot 30"]));
  await page.getByRole("button", { name: "Close settings" }).click();
  const map = page.getByRole("img", { name: "Universe map" });
  const feed = page.getByRole("region", { name: "Recent reports" });
  await expect(feed.getByRole("button", { name: /^Show / })).toHaveText(
    ["Jita", "Niyabainen", "Perimeter", "New Caldari"],
    { timeout: 15_000 },
  );
  // Sightings, not kills.
  await expect(
    feed.getByRole("list", { name: "Intel sighting of 3 pilots, not a kill" }),
  ).toBeVisible();
  await expect(feed.getByRole("list", { name: "Intel sighting, not a kill" })).toBeVisible();
  await expect(feed).toContainText("Number unknown");
  await expect(feed).not.toContainText("Pilot 2");
  await expect(feed.getByText("Gate: Perimeter", { exact: true })).toBeVisible();
  await expect(feed.getByText("ESS", { exact: true })).toBeVisible();
  // An age of 10 minutes or more stays inside its row.
  const age = feed.getByRole("list", { name: "Intel sighting, not a kill" }).getByText("12:00");
  expect(
    await age.evaluate((el) => {
      const row = el.closest("li");
      return row === null ? null : row.scrollWidth - row.clientWidth;
    }),
  ).toBe(0);

  // The enemies of a kill and of intel in one system: every ship's name starts at the same place.
  // (The line of a kill's result is not one of them.)
  const jita = feed.getByRole("listitem").filter({ hasText: "Pilot 70" }).first();
  const starts = await jita
    .locator("li:not(:has([data-standing]))")
    .getByRole("link", { name: /^Killmails of (Rifter|Rupture|Tempest|Sabre)/ })
    .evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().x)));
  expect(starts.length).toBeGreaterThan(2);
  expect(new Set(starts).size).toBe(1);
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("list", { name: "Matching systems" }).getByRole("button").first().click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByText("3 pilots \u00b7 1:00")).toBeVisible();
  await expect(map.getByText("intel \u00b7 12:00 \u00b7 nv")).toBeVisible();
  // The new-report accent expires even while the report clock is fixed.
  await expect(feed.locator("[data-fresh]")).toHaveCount(0, { timeout: 15_000 });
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
