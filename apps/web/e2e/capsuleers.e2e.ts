import { expect, test } from "./support/browser.fixture";
import { openSearch } from "./support/system-search";

const pilot = (name: string, id: number | null, rest: object) => ({
  name,
  characterId: id,
  corporationId: id === null ? null : 98000000 + (id % 100),
  allianceId: null,
  corporationName: id === null ? null : "Some Corporation",
  allianceName: null,
  ticker: id === null ? null : "CORP",
  securityStatus: null,
  birthday: null,
  isNpcCorp: null,
  kills: null,
  losses: null,
  recentKillCount72h: null,
  relation: "neutral",
  classification: "unknown",
  reasons: [],
  ...rest,
});

test("Capsuleers analyzes a pasted Local list and keeps the result over a visit to Intel (server mocked)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  const received: string[] = [];
  await page.route("**/api/local/analyze", (route) => {
    received.push((route.request().postDataJSON() as { text: string }).text);
    return route.fulfill({
      json: {
        verdict: "leave",
        reasons: ["hostilePresent", "hunterPresent", "gangMemberPresent"],
        // As the server sorts them: by danger, friends last.
        pilots: [
          pilot("Pilot Alpha", 91000010, {
            allianceId: 99000010,
            allianceName: "Some Alliance",
            ticker: "SOME",
            kills: 210,
            losses: 15,
            recentKillCount72h: 4,
            relation: "hostile",
            classification: "hunter",
            reasons: ["hostileStanding", "lowSecurityStatus", "highKillRatio", "recentKills"],
          }),
          pilot("Pilot With A Rather Long Name", 91000011, {
            kills: 48,
            losses: 6,
            recentKillCount72h: 1,
            classification: "hunter",
            reasons: ["highKillRatio", "recentKills"],
          }),
          pilot("Pilot Bravo", null, {}),
          pilot("Pilot Charlie", 91000012, {
            kills: 1,
            losses: 8,
            recentKillCount72h: 0,
            classification: "prey",
            reasons: ["moreLossesThanKills", "youngCharacter", "npcCorpLowKills"],
          }),
          pilot("Pilot Delta", 91000013, { relation: "friendly", kills: 3, losses: 3 }),
          pilot("Pilot Echo", 91000014, { relation: "friendly" }),
        ],
        gangs: [
          {
            gangId: "gang-1",
            memberCount: 7,
            matchedNames: ["Pilot Alpha"],
            lastSystemId: 30002813,
            lastSystemName: "Tama",
            lastSeenAt: "2026-12-09T09:10:00.000Z",
            lastSource: "killmail",
            capabilities: ["interdictor", "cyno"],
            confidence: 0.85,
          },
        ],
        personalized: true,
        analyzedAt: "2026-12-09T09:15:00.000Z",
      },
    });
  });
  const copy = (text: string) => page.evaluate((t) => navigator.clipboard.writeText(t), text);

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  const menu = page.getByRole("navigation", { name: "Pages" });
  await expect(menu.getByRole("link", { name: "Intel" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Local", exact: true })).toBeHidden();

  // A paste into a field is just that.
  const search = await openSearch(page);
  await copy("Jita");
  await search.focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(search).toHaveValue("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  const selected = page.getByRole("region", { name: "Selected system" });
  await expect(selected).toContainText("Jita");

  // Anywhere else it is the Local list: the page goes to Capsuleers and analyzes it.
  const list = "Pilot Alpha\nPilot Bravo\nPilot Charlie";
  await copy(list);
  await page.getByRole("heading", { level: 1 }).focus(); // out of the search box
  await page.keyboard.press("ControlOrMeta+V");
  await expect(page).toHaveURL(/#\/capsuleers$/);
  await expect(page).toHaveTitle("Capsuleers – yomawari");
  const local = page.getByRole("region", { name: "Local", exact: true });
  await expect(local.getByRole("status")).toContainText("Leave");
  await expect(local.getByRole("status")).toContainText("In local6Hostile1Neutral3Friendly2");
  expect(received.at(-1)?.replaceAll("\r", "")).toBe(list);
  await expect(page.getByRole("region", { name: "Active gangs detected in local" })).toBeVisible();
  const table = local.getByRole("table", { name: "Pilots in local" });
  await expect(table.getByRole("rowheader")).toHaveCount(4);
  await expect(table.getByRole("link", { name: /^Killmails of Pilot Alpha/ })).toBeVisible();
  await expect(table.getByRole("link", { name: /Pilot Bravo/ })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("capsuleers.png", { fullPage: true });

  // The reasons open under the row, and the friends from their one line.
  await table.getByRole("button", { name: "Why Pilot Alpha" }).click();
  await expect(table.getByText("Hostile standing, Low security status")).toBeVisible();
  await table.getByRole("button", { name: "2 friendly pilots" }).click();
  await expect(table.getByRole("rowheader")).toHaveCount(6);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("capsuleers-open.png", { fullPage: true });

  // Intel is as it was left, and so is Capsuleers.
  await menu.getByRole("link", { name: "Intel" }).click();
  await expect(selected).toContainText("Jita");
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(local).toBeHidden();
  await page.getByRole("banner").getByRole("link", { name: "About and licences" }).click();
  await page.getByRole("link", { name: "Back to the map" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await menu.getByRole("link", { name: "Capsuleers" }).click();
  await expect(table.getByRole("rowheader")).toHaveCount(6);

  // A narrow window: the rows are cut at the names, and nothing scrolls sideways.
  await page.setViewportSize({ width: 375, height: 700 });
  const fits = () =>
    local.evaluate((section) => {
      const header = document.querySelector("header");
      return (
        section.scrollWidth <= section.clientWidth &&
        header !== null &&
        header.scrollWidth <= header.clientWidth
      );
    });
  expect(await fits()).toBe(true);
  await table.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("capsuleers-phone.png", { fullPage: true });

  // The button reads the clipboard too, from the keyboard, and shows the new result from the top.
  expect(await local.evaluate((section) => section.scrollTop)).toBeGreaterThan(0);
  await copy("Pilot Alpha");
  await local.getByRole("button", { name: "Import Local from clipboard" }).press("Enter");
  await expect(table.getByRole("rowheader")).toHaveCount(4);
  expect(received.at(-1)).toBe("Pilot Alpha");
  expect(await local.evaluate((section) => section.scrollTop)).toBe(0);
});

test("Capsuleers says so when the clipboard cannot be read or is empty", async ({ page }) => {
  // A browser that refuses the clipboard, then one whose clipboard is empty.
  await page.addInitScript(() => {
    let reads = 0;
    navigator.clipboard.readText = () =>
      reads++ === 0
        ? Promise.reject(new DOMException("denied", "NotAllowedError"))
        : Promise.resolve("");
  });
  await page.goto("/#/capsuleers");
  const local = page.getByRole("region", { name: "Local", exact: true });
  await expect(local).toContainText("Copy the Local member list in EVE");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("capsuleers-empty.png", { fullPage: true });
  const importButton = page.getByRole("button", { name: "Import Local from clipboard" });

  await importButton.click();
  await expect(local.getByRole("alert")).toContainText("Could not read the clipboard.");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("capsuleers-clipboard-error.png", { fullPage: true });

  await importButton.click();
  await expect(local.getByRole("alert")).toContainText("The clipboard is empty.");
});
