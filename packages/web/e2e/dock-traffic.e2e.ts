import { expect, test } from "./support/browser.fixture";
import { openSearch } from "./support/system-search";

test("selected dock reuses the Feed socket without idle or event file HTTP", async ({ page }) => {
  await page.clock.install();
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({ json: { systemId: 30000142 } }),
  );
  let send: (data: string) => void = () => undefined;
  let sockets = 0;
  await page.routeWebSocket(/ws:\/\/localhost:\d+\//, (socket) => {
    sockets++;
    send = (data) => {
      socket.send(data);
    };
  });
  const calls: string[] = [];
  const once: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/(?:sessions\/current|contact-lists|universe\.json)$/.test(path))
      once.push(path.split("/").at(-1) ?? "");
    if (path.startsWith("/killmails/")) calls.push(path);
  });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText(
    "No reports in the last 10 minutes.",
  );
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  const dock = page.getByRole("region", { name: "Selected system" });
  await expect(dock).toContainText("No recent kills.");
  await expect(
    page.getByText("Could not read your contacts: friends may show as enemies."),
  ).toHaveCount(0);
  // The dock uses the login, contacts and map file that the page has already read.
  expect(once.sort()).toEqual(["contact-lists", "current", "universe.json"]);
  const baseline = calls.length;
  // Less than the 3 minutes after which a quiet feed is checked.
  for (let i = 0; i < 2; i++) await page.clock.fastForward(60_000);
  expect(calls.slice(baseline)).toEqual([]);
  const now = await page.evaluate(() => new Date().toISOString());
  const participant = {
    characterId: 90000009,
    corporationId: 98000002,
    allianceId: null,
    shipTypeId: 587,
    shipGroupId: 1,
  };
  const publish = (sequence: number, systemId: number) => {
    send(
      JSON.stringify({
        v: 1,
        type: "killmail.observed",
        id: `dock-${String(sequence)}`,
        at: now,
        names: { "90000009": "Synthetic Dock Pilot", "587": "Rifter" },
        tickers: {},
        omitted: [],
        killmails: [
          {
            id: sequence,
            sequence,
            systemId,
            occurredAt: now,
            publishedAt: now,
            totalValue: 100,
            victim: participant,
            attackers: [],
          },
        ],
      }),
    );
  };
  publish(1, 30000144);
  await expect(dock).toContainText("No recent kills.");
  publish(2, 30000142);
  await expect(dock).toContainText("Synthetic Dock Pilot");
  expect(calls.slice(baseline)).toEqual([]);
  expect(sockets).toBe(1);
  await expect(
    dock.getByRole("link", { name: /^Killmails of Synthetic Dock Pilot/ }),
  ).toHaveAttribute("href", /zkillboard/);
});
