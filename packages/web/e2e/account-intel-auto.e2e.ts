import { expect, test, type Page } from "@playwright/test";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";

async function visibility(page: Page, state: DocumentVisibilityState) {
  await page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

test("automatically reads a monitored pilot without actor or Feed changes and pauses when unavailable", async ({
  page,
  baseURL,
}) => {
  test.skip(
    ![
      "YOMAWARI_E2E_ACCOUNT_INTEL",
      "YOMAWARI_E2E_ACCOUNT_LATEST_SNAPSHOT",
      "YOMAWARI_E2E_OFFLINE",
    ].every((name) => process.env[name] === "1"),
    "Requires the combined offline roster Intel fixture",
  );
  if (!baseURL) throw new Error("Expected an isolated fixture origin");
  const origin = new URL(baseURL).origin;
  await page
    .context()
    .route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
  await page.context().routeWebSocket("**/*", (socket) => socket.close());
  await useSyntheticLogFolder(page);
  await page.clock.install();

  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const active = page.getByLabel("Characters: Test Pilot");
  await active.click();
  const added = page.waitForEvent(
    "framenavigated",
    (frame) => frame === page.mainFrame() && new URL(frame.url()).pathname === "/",
  );
  await page.getByRole("button", { name: "Add character" }).click();
  await added;
  await page.route("**/api/v1/sessions/current/online-locations", async (route) =>
    route.fulfill({
      json: {
        observedAt: await page.evaluate(() => new Date().toISOString()),
        markers: [{ characterId: 90000002, characterName: "Second Pilot", systemId: 30002187 }],
      },
    }),
  );
  await visibility(page, "visible");
  await expect(page.getByTestId("pilot-marker")).toHaveText(/Second Pilot/);

  const localTime = await page.evaluate(() => new Date().toISOString());
  for (const [id, name] of [
    [90000001, "Test Pilot"],
    [90000002, "Second Pilot"],
  ] as const) {
    await appendIntelLog(
      page,
      "Local",
      [{ time: localTime, speaker: "EVE System", text: "Channel changed to Local : Jita" }],
      id,
      name,
    );
  }

  const monitor = await page.evaluateHandle(() => {
    let permitted = true;
    let listings = 0;
    const folder = FileSystemDirectoryHandle.prototype;
    const original: unknown = Object.getOwnPropertyDescriptor(folder, "keys")?.value;
    if (typeof original !== "function") throw new Error("Expected synthetic folder listing method");
    folder.keys = function () {
      listings += 1;
      return Reflect.apply(original, this, []) as ReturnType<FileSystemDirectoryHandle["keys"]>;
    };
    const file = FileSystemHandle.prototype as FileSystemHandle & {
      queryPermission(descriptor: { mode: "read" }): Promise<PermissionState>;
    };
    const permission: unknown = Object.getOwnPropertyDescriptor(file, "queryPermission")?.value;
    if (typeof permission !== "function") throw new Error("Expected synthetic permission method");
    file.queryPermission = function (descriptor) {
      return permitted
        ? (Reflect.apply(permission, this, [descriptor]) as Promise<PermissionState>)
        : Promise.resolve("denied");
    };
    return {
      listings: () => listings,
      deny: () => {
        permitted = false;
      },
    };
  });
  const countReads = () => monitor.evaluate(({ listings }) => listings());
  const intel = page.getByRole("region", { name: "Local Intel preview" });
  const feed = page.getByRole("region", { name: "Unclassified latest reports" });
  const start = intel.getByRole("button", { name: "Start automatic Intel reading" });
  const pause = intel.getByRole("button", { name: "Pause automatic Intel reading" });
  const rows = intel.getByRole("listitem");
  const sample = async (
    count: number,
    listener = { id: 90000002, name: "Second Pilot" },
    stamp?: string,
  ) => {
    const time = stamp ?? (await page.evaluate(() => new Date().toISOString()));
    await appendIntelLog(
      page,
      "Fixture example",
      [
        {
          time,
          speaker: "Private Fixture Speaker",
          text: "Jita +" + String(count) + " PRIVATE-CANARY",
        },
      ],
      listener.id,
      listener.name,
    );
    return time;
  };
  const alpha = { id: 90000001, name: "Test Pilot" };
  const warning = intel.getByText("Nearby Intel in Jita for Second Pilot (stargates only).");
  const baseline = await sample(2);
  await sample(2, alpha, baseline);
  await intel.getByRole("button", { name: "Choose Intel log folder" }).click();
  await intel.getByRole("checkbox", { name: "Second Pilot" }).check();
  await intel.getByRole("checkbox", { name: "Test Pilot" }).check();
  const verifiedLocal = intel.getByText("Second Pilot: Local position confirmed in Jita.");
  const offlineLocal = intel.getByText("Test Pilot: Current Local position not verified.");
  await page.clock.fastForward(6_000);
  expect(await countReads()).toBe(0);

  const requests: { url: string; body: string | null }[] = [];
  page.on("request", (request) => {
    requests.push({ url: request.url(), body: request.postData() });
  });
  await start.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveText(/Test Pilot.*Second Pilot.*2 reported/);
  await expect(warning).toHaveCount(0);
  await expect(verifiedLocal).toBeVisible();
  await expect(offlineLocal).toBeVisible();
  await feed.getByRole("tab", { name: "Second Pilot" }).click();
  await sample(4);
  await page.clock.fastForward(5_000);
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveText(/Second Pilot.*4 reported/);
  await expect(active).toBeVisible();
  await expect(warning).toHaveCount(0); // First automatic scan is a baseline.
  await page.clock.fastForward(1_100);
  const liveStamp = await sample(7, alpha);
  await page.clock.fastForward(5_000);
  await expect(warning).toHaveCount(1); // A observed it; only B has a confirmed nearby position.
  await expect(rows.first()).toHaveText(/Test Pilot.*7 reported/);
  await sample(7, undefined, liveStamp);
  await page.clock.fastForward(5_000);
  await expect(rows.first()).toHaveText(/Test Pilot.*Second Pilot.*7 reported/);
  await expect(warning).toHaveCount(1);

  const statusIntel = async (text: string) => {
    await appendIntelLog(
      page,
      "Fixture example",
      [{ time: await page.evaluate(() => new Date().toISOString()), text: "Jita " + text }],
      alpha.id,
      alpha.name,
    );
    await page.clock.fastForward(5_000);
  };
  await statusIntel("nv");
  await expect(rows.first()).toHaveText(/not visible/i);
  await expect(warning).toHaveCount(1);
  await statusIntel("clr");
  await expect(rows.first()).toHaveText(/clear/i);
  await expect(warning).toHaveCount(0);

  await visibility(page, "hidden");
  await expect(rows).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  await expect(verifiedLocal).toHaveCount(0);
  const beforeHide = await countReads();
  await sample(5);
  await page.clock.fastForward(15_000);
  expect(await countReads()).toBe(beforeHide);
  await visibility(page, "visible");
  await expect(intel.getByRole("checkbox", { name: "Second Pilot" })).toBeChecked();
  await page.clock.fastForward(5_000);
  await expect(rows).toHaveCount(6);
  await expect(verifiedLocal).toBeVisible();
  await expect(rows.first()).toHaveText(/5 reported/);
  await expect(warning).toHaveCount(0);
  await expect(rows.filter({ hasText: /2 reported/ })).toHaveCount(1);

  await active.click();
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(page.getByLabel("Characters: Second Pilot")).toBeVisible();
  await expect(pause).toBeVisible();
  await expect(rows).toHaveCount(6);
  await expect(verifiedLocal).toBeVisible();

  // Authorization becomes temporarily unavailable without a visibility or actor change.
  let settingsUnavailable = true;
  await page.route("**/api/v1/characters/*/settings", (route) =>
    settingsUnavailable ? route.fulfill({ status: 503 }) : route.fallback(),
  );
  await page.clock.fastForward(30_000);
  await expect(
    intel.getByText("Could not verify characters and saved Intel channels."),
  ).toBeVisible();
  await expect(verifiedLocal).toHaveCount(0);
  settingsUnavailable = false;
  await page.clock.fastForward(30_000);
  await expect(intel.getByRole("checkbox", { name: "Second Pilot" })).toBeChecked();
  await expect(verifiedLocal).toHaveCount(0);
  await page.clock.fastForward(5_000);
  await expect(verifiedLocal).toBeVisible();

  await pause.click();
  const beforePause = await countReads();
  await page.clock.fastForward(10_000);
  expect(await countReads()).toBe(beforePause);
  await start.click();
  await expect(rows).toHaveCount(6);
  await expect(pause).toBeVisible();
  await monitor.evaluate(({ deny }) => {
    deny();
  });
  await page.clock.fastForward(5_000);
  await expect(intel.getByText("Permission to read the Intel folder is missing.")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await expect(start).toBeDisabled();
  await expect(verifiedLocal).toHaveCount(0);

  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(intel).toHaveCount(0);
  const afterLogout = await countReads();
  await page.clock.fastForward(60_000);
  expect(await countReads()).toBe(afterLogout);
  for (const { url, body } of requests) {
    expect(url + (body ?? "")).not.toMatch(/PRIVATE-CANARY|Private(?:%20|\+)Fixture/i);
    expect(["/api/ingest/events", "/api/v1/characters"]).not.toContain(new URL(url).pathname);
  }
});
