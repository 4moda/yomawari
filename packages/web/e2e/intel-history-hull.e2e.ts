import { expect, mockEventStream, test } from "./support/browser.fixture";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";
import { ago, latestFile, nobody, report, side } from "./support/recent-kills";

test("shows same-system historical samples without an extra history request", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(45_000);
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
  await page.route("**/api/v1/characters/*/settings", (route) =>
    route.fulfill({
      json: {
        intelChannels: ["North Intel"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 5,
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
  const paths: string[] = [];
  page.on("request", (request) => {
    paths.push(new URL(request.url()).pathname);
  });
  await page.route("**/killmails/v1/latest.json", (route) =>
    route.fulfill({
      headers: { date: new Date(ago(0)).toUTCString() },
      json: latestFile(
        [
          ...[600, 900, 1200, 1500, 1800].map((seconds, i) =>
            report(30000142, side(30, [i === 4 ? 26 : 25], seconds), nobody),
          ),
          // Other system: four conflicting samples and an older raw event mark the retained
          // coverage envelope but can never vote for Jita.
          ...[600, 900, 1200, 1500, 3900].map((seconds) =>
            report(30000144, side(30, [26], seconds), nobody),
          ),
        ],
        { since: ago(75 * 60) },
      ),
    }),
  );
  await useSyntheticLogFolder(page);
  await page.goto("/#/settings");
  await appendIntelLog(page, "North Intel", [{ text: "Jita Pilot 30 +2", time: ago(40) }]);
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await expect(page.getByRole("dialog").getByText("1 line read", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close settings" }).click();

  const feed = page.getByRole("region", { name: "Recent reports" });
  const row = feed
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Show Jita on the map" }) })
    .first();
  await expect(row.getByText(/Estimated Rifter \(80%\).*4\/5 observed/)).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    row.getByTitle(/same system.*4\/5 one-attacker observations.*not current probability/),
  ).toHaveCount(1);
  await expect(row.getByRole("link", { name: /Killmails of Pilot 30/ })).toHaveAttribute(
    "href",
    "https://zkillboard.com/character/30/",
  );
  await expect(row.getByRole("link", { name: /Rifter/ })).toHaveCount(0);
  await expect(row.getByText("+2 more")).toBeVisible();
  expect(paths.filter((path) => path === "/killmails/v1/latest.json")).toHaveLength(1);
  expect(paths.some((path) => path.endsWith("/history.json"))).toBe(false);
});
