import { expect, test } from "@playwright/test";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";

test("merges exact roster Intel copies without uploading log content or switching characters", async ({
  page,
  baseURL,
}) => {
  test.skip(
    process.env["YOMAWARI_E2E_ACCOUNT_INTEL"] !== "1" ||
      process.env["YOMAWARI_E2E_ACCOUNT_LATEST_SNAPSHOT"] !== "1" ||
      process.env["YOMAWARI_E2E_OFFLINE"] !== "1",
    "Requires the combined offline roster Intel fixture",
  );
  if (!baseURL) throw new Error("Expected isolated test origin");
  const context = page.context();
  const origin = new URL(baseURL).origin;
  await context.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await context.routeWebSocket("**/*", (socket) => socket.close());
  await useSyntheticLogFolder(page);

  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  await page.getByLabel("Characters: Test Pilot").click();
  const afterAdd = page.waitForEvent(
    "framenavigated",
    (frame) => frame === page.mainFrame() && new URL(frame.url()).pathname === "/",
  );
  await page.getByRole("button", { name: "Add character" }).click();
  await afterAdd;
  // Simulate the active actor offline in the map's verified online response, without changing
  // the real synthetic account/session/roster. A monitored character's logs remain independent.
  await page.route("**/api/v1/sessions/current/online-locations", (route) =>
    route.fulfill({
      json: {
        observedAt: new Date().toISOString(),
        markers: [{ characterId: 90000002, characterName: "Second Pilot", systemId: 30002187 }],
      },
    }),
  );
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const markers = page.getByTestId("pilot-marker");
  await expect(markers).toHaveCount(1);
  await expect(markers).toContainText("Second Pilot");

  const intel = page.getByRole("region", { name: "Local Intel preview" });
  const feed = page.getByRole("region", { name: "Unclassified latest reports" });
  const scan = intel.getByRole("button", { name: "Read Intel reports" });
  await expect(scan).toBeDisabled();
  const observed = new Date().toISOString();
  const fake = {
    text: "Jita +2 PRIVATE-CANARY",
    speaker: "Private Fixture Speaker",
    time: observed,
  };
  await appendIntelLog(page, "Fixture example", [fake], 90000002, "Second Pilot");
  await appendIntelLog(
    page,
    "Fixture example",
    [{ ...fake, text: "Amarr +3" }],
    90000003,
    "Unknown Pilot",
  );
  await appendIntelLog(
    page,
    "Unmonitored Channel",
    [{ ...fake, text: "Amarr +3" }],
    90000001,
    "Test Pilot",
  );
  const requests: { url: string; body: string | null }[] = [];
  page.on("request", (request) => {
    requests.push({ url: request.url(), body: request.postData() });
  });
  await feed.getByRole("tab", { name: "Second Pilot" }).click();
  await intel.getByRole("button", { name: "Choose Intel log folder" }).click();
  await intel.getByRole("checkbox", { name: "Test Pilot" }).check();
  await intel.getByRole("checkbox", { name: "Second Pilot" }).check();
  await expect(intel.getByRole("checkbox", { name: "Unknown Pilot" })).toHaveCount(0);
  await scan.click();
  const rows = intel.getByRole("listitem");
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveText(/Second Pilot.*Jita.*Sighting.*2 reported/);
  const first = await rows.elementHandle();
  await appendIntelLog(page, "Fixture example", [fake], 90000001, "Test Pilot");
  await scan.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveText(/Test Pilot, Second Pilot.*Jita.*Sighting.*2 reported/);
  expect(await first.evaluate((row) => row.isConnected)).toBe(true);
  await expect(page.getByLabel("Characters: Test Pilot")).toBeVisible();
  await expect(intel.getByText(/Private Fixture Speaker|PRIVATE-CANARY|Amarr/)).toHaveCount(0);

  await scan.click();
  await expect(scan).toBeEnabled();
  await expect(rows).toHaveCount(1);
  await page.getByLabel("Characters: Test Pilot").click();
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(page.getByLabel("Characters: Second Pilot")).toBeVisible();
  await expect(intel.getByRole("checkbox", { name: "Second Pilot" })).toBeChecked();
  await scan.click();
  await expect(scan).toBeEnabled();
  await expect(rows).toHaveCount(1);
  for (const { url, body } of requests) {
    expect(url + (body ?? "")).not.toMatch(/PRIVATE-CANARY|Private(?:%20|\+)Fixture/i);
    expect(["/api/ingest/events", "/api/v1/characters"]).not.toContain(new URL(url).pathname);
  }
});
