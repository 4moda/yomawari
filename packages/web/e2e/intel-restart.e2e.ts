import { expect, test } from "./support/browser.fixture";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";

const CHARACTER = 90000001;

test("keeps recent named Intel through an API outage, reload and renewed folder permission", async ({
  page,
}) => {
  test.setTimeout(70_000);
  await page.clock.install();
  await useSyntheticLogFolder(page);
  await page.addInitScript(() => {
    let notes = 0;
    Object.defineProperty(window, "playedNotes", { get: () => notes });
    // Observe scheduled notes without emitting system audio.
    class CountingContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume() {
        return Promise.resolve();
      }
      createGain() {
        return {
          gain: { setValueAtTime: () => 0, linearRampToValueAtTime: () => 0 },
          connect: () => ({}),
        };
      }
      createOscillator() {
        return {
          frequency: { value: 0 },
          connect: (gain: object) => gain,
          start: () => {
            notes += 1;
          },
          stop: () => undefined,
        };
      }
    }
    Object.assign(window, { AudioContext: CountingContext });
  });
  const notes = () => page.evaluate(() => Reflect.get(window, "playedNotes") as number);

  let unavailable = false;
  let lookupFailures = 0;
  let reconnectFailures = 0;
  let sockets = 0;
  let disconnect: (() => Promise<void>) | undefined;
  await page.routeWebSocket(/ws:\/\/localhost:\d+\/\?v=1&ticket=/, (socket) => {
    sockets += 1;
    disconnect = () => socket.close();
  });
  await page.route("**/api/v1/sessions/current", (route) => {
    if (!unavailable) return route.continue();
    reconnectFailures += 1;
    return route.fulfill({ status: 503 });
  });
  const known = [
    { characterId: 41, name: "Synthetic Before", corporationId: 98000002, allianceId: null },
    { characterId: 42, name: "Synthetic Outage", corporationId: 98000002, allianceId: null },
    { characterId: 43, name: "Synthetic Fresh", corporationId: 98000002, allianceId: null },
  ];
  await page.route("**/api/v1/characters?*", (route) => {
    const names = new URL(route.request().url()).searchParams.getAll("name");
    if (unavailable && names.includes("Synthetic Outage")) {
      lookupFailures += 1;
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({
      json: { pilotProfiles: known.filter(({ name }) => names.includes(name)) },
    });
  });
  await page.route("**/api/v1/characters/*/settings", (route) =>
    unavailable
      ? route.fulfill({ status: 503 })
      : route.fulfill({
          json: {
            intelChannels: ["North Intel"],
            watchRange: 2,
            locale: "en",
            reportMinutes: 10,
            alertJumps: 5,
            alertSound: true,
            theme: "dark",
          },
        }),
  );

  await page.goto("/#/settings");
  const historical = await page.evaluate(() => new Date(Date.now() - 60_000).toISOString());
  await appendIntelLog(
    page,
    "Local",
    [
      {
        speaker: "EVE System",
        text: "Channel changed to Local : Jita",
        time: historical,
      },
    ],
    CHARACTER,
  );
  await appendIntelLog(
    page,
    "North Intel",
    [
      { text: "Jita Synthetic Before Sabre", time: historical },
      {
        text: "Amarr Synthetic Before Loki",
        time: await page.evaluate(() => new Date(Date.now() - 11 * 60_000).toISOString()),
      },
    ],
    CHARACTER,
  );
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByRole("dialog").getByText("1 line read", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close settings" }).click();

  const feed = page.getByRole("region", { name: "Recent reports" });
  const before = feed.getByRole("link", { name: "Killmails of Synthetic Before" });
  const during = feed.getByRole("link", { name: "Killmails of Synthetic Outage" });
  await expect(page.getByText("Test Pilot is in Jita.")).toBeAttached();
  await expect(before).toBeVisible({ timeout: 15_000 });
  await expect(feed.getByRole("button", { name: "Show Amarr on the map" })).toHaveCount(0);
  expect(await notes()).toBe(0);
  await expect.poll(() => sockets).toBe(1);

  if (!disconnect) throw new Error("Expected the socket");
  unavailable = true;
  await disconnect();
  await appendIntelLog(
    page,
    "North Intel",
    [{ text: "Perimeter Synthetic Outage Loki", time: historical }],
    CHARACTER,
  );
  await expect.poll(() => lookupFailures).toBeGreaterThan(0);
  await expect.poll(() => reconnectFailures).toBeGreaterThan(0);
  await expect(before).toBeVisible();
  await expect(during).toHaveCount(0);
  // The header says so, only while it lasts.
  const failing = page.getByRole("banner").getByRole("link", {
    name: "Settings: Could not process intel lines. Trying again: nothing to do here.",
  });
  await expect(failing).toBeVisible();
  unavailable = false;
  await expect.poll(() => sockets).toBe(2);
  await expect(during).toBeVisible({ timeout: 15_000 });
  await expect(failing).toHaveCount(0);
  expect(await notes()).toBe(0);

  // A positive control: a fresh message does alert from the synthetic Local position.
  await appendIntelLog(
    page,
    "North Intel",
    [
      {
        speaker: "Fresh Scout",
        text: "New Caldari Synthetic Fresh Loki",
        time: await page.evaluate(() => new Date().toISOString()),
      },
    ],
    CHARACTER,
  );
  await page.clock.fastForward(10_000);
  const fresh = feed.getByRole("link", { name: "Killmails of Synthetic Fresh" });
  await expect(fresh).toBeVisible({ timeout: 15_000 });
  await expect.poll(notes).toBeGreaterThan(0);

  unavailable = true;
  await page.reload();
  await expect(page.getByText(/Could not check your session/)).toBeVisible();
  unavailable = false;
  await expect(fresh).toBeVisible({ timeout: 15_000 });
  await expect(during).toBeVisible();
  expect(await notes()).toBe(0);

  // A restored File System Access handle can return prompt after a browser restart.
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
  await page.reload();
  const resume = page.getByRole("button", { name: "Resume reading" });
  await expect(resume).toBeVisible();
  await expect(fresh).toHaveCount(0);
  await resume.click();
  await expect(fresh).toBeVisible({ timeout: 15_000 });
  await expect(during).toBeVisible();
  await expect(feed.getByRole("button", { name: "Show Amarr on the map" })).toHaveCount(0);
  expect(await notes()).toBe(0);
});
