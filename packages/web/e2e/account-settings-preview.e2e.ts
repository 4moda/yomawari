import { expect, test, type Page } from "@playwright/test";

const enabled =
  process.env["YOMAWARI_E2E_ACCOUNT_SWITCH"] === "1" &&
  process.env["YOMAWARI_E2E_ACCOUNT_PREFERENCES"] === "1";
const alpha = 90000001;
const bravo = 90000002;
const settingsPath = (id: number) => `/api/v1/characters/${String(id)}/settings`;
const syncPath = (id: number) => `/api/v1/characters/${String(id)}/jump-bridges/sync`;
const selectPath = "/api/v1/sessions/current/active-character";
const alphaBridge = [{ from: 30000142, to: 30000143, kind: "jumpBridge" }];
const bravoBridge = [{ from: 30002187, to: 30002189, kind: "jumpBridge" }];

async function saved(page: Page, id: number): Promise<unknown> {
  const response = await page.request.get(`/api/v1/characters/${String(id)}/jump-bridges`);
  expect(response.ok()).toBe(true);
  return response.json();
}

const remainingSettings = {
  intelChannels: ["Fixture example"],
  watchRange: 4,
  locale: "en",
  reportMinutes: 15,
  alertJumps: 5,
};

function gate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

async function sessionCookie(page: Page) {
  const cookie = (await page.context().cookies()).find(({ name }) => name === "yomawari_session");
  if (!cookie || !cookie.httpOnly) throw new Error("Expected the HttpOnly fixture cookie");
  return cookie.value;
}

test("shares only the saved preference, preserves each pilot's Ansiblex, and discards stale responses", async ({
  page,
  baseURL,
}) => {
  test.skip(!enabled, "Requires the opt-in account preference and Ansiblex fixture");
  if (!baseURL) throw new Error("Expected the isolated preview origin");
  const localOrigin = new URL(baseURL).origin;
  await page
    .context()
    .route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === localOrigin ? route.continue() : route.abort(),
    );
  const requests: { method: string; path: string }[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/") || path.startsWith("/killmails/"))
      requests.push({ method: request.method(), path });
  });
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const a = page.getByLabel("Characters: Test Pilot");
  const b = page.getByLabel("Characters: Second Pilot");
  await a.click();
  const added = page.waitForEvent(
    "framenavigated",
    (frame) => frame === page.mainFrame() && new URL(frame.url()).pathname === "/",
  );
  await page.getByRole("button", { name: "Add character" }).click();
  await added;

  const shared = page.getByRole("region", { name: "Shared Settings preview" });
  const option = shared.getByRole("checkbox", { name: "Saved alert sound preference" });
  const bridges = page.getByRole("region", { name: "Ansiblex jump bridges" });
  const sync = bridges.getByRole("button", { name: "Sync from ESI" });
  const initialCookie = await sessionCookie(page);
  await expect(option).toBeChecked();
  const aUpdate = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === settingsPath(alpha) && request.method() === "PUT",
  );
  await option.click();
  expect((await aUpdate).postDataJSON()).toEqual({ ...remainingSettings, alertSound: false });
  await expect(shared.getByRole("status")).toHaveText("Preference saved.");
  await expect(option).not.toBeChecked();

  await sync.click();
  await expect(bridges.getByRole("status")).toHaveText("Jump bridges synced.");
  expect(await saved(page, alpha)).toMatchObject({ bridges: alphaBridge });
  await test.step("applies a verified zero and preserves the restored list on an upstream error", async () => {
    const empty = page.waitForResponse(
      (response) => new URL(response.url()).pathname === syncPath(alpha),
    );
    await sync.click();
    expect((await empty).status()).toBe(200);
    await expect(bridges.getByRole("status")).toHaveText("Sync complete: no jump bridges found.");
    expect(await saved(page, alpha)).toMatchObject({ bridges: [] });
    await expect(bridges.getByRole("listitem")).toHaveCount(0);

    await sync.click();
    await expect(bridges.getByRole("status")).toHaveText("Jump bridges synced.");
    await expect(bridges.getByRole("listitem")).toHaveCount(0);
    expect(await saved(page, alpha)).toMatchObject({ bridges: alphaBridge });
    const rejected = page.waitForResponse(
      (response) => new URL(response.url()).pathname === syncPath(alpha),
    );
    await sync.click();
    expect((await rejected).status()).toBe(503);
    await expect(bridges.getByRole("status")).toContainText("Could not confirm the sync");
    expect(await saved(page, alpha)).toMatchObject({ bridges: alphaBridge });
  });

  const finished = gate();
  const held = gate();
  const release = gate();
  let committedA: number | undefined;
  await page.route(
    `**${syncPath(alpha)}`,
    async (route) => {
      const response = await route.fetch();
      committedA = response.status();
      held.open();
      await release.promise;
      await route.fulfill({ response }).catch(() => {});
      finished.open();
    },
    { times: 1 },
  );
  await sync.click();
  try {
    await held.promise;
    expect(committedA).toBe(200);
    await expect(bridges.getByRole("status")).toContainText("Checking ESI");
    // Settings and Ansiblex remain available for a selected browser even without a location answer.
    await page.route(
      `**/api/v1/characters/${String(bravo)}/location`,
      (route) =>
        route.fulfill({
          status: 503,
          json: { error: { code: "unavailable", message: "Fixture location unavailable" } },
        }),
      { times: 1 },
    );
    const switchHeld = gate();
    const switchArrived = gate();
    await page.route(
      `**${selectPath}`,
      async (route) => {
        switchArrived.open();
        await switchHeld.promise;
        await route.continue();
      },
      { times: 1 },
    );
    await a.click();
    await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
    try {
      await switchArrived.promise;
      await expect(shared).toHaveCount(0);
      await expect(bridges).toHaveCount(0);
    } finally {
      switchHeld.open();
    }

    await expect(b).toBeFocused();
    await expect(page.getByText("Could not load the selected character’s location.")).toBeVisible();
    await expect(option).toBeVisible();
    await expect(option).not.toBeChecked();
    expect(await saved(page, bravo)).toMatchObject({ bridges: [] });
    await expect(bridges.getByRole("listitem")).toHaveCount(0);
    await sync.click();
    await expect(bridges.getByRole("status")).toHaveText("Jump bridges synced.");
    await expect(bridges.getByRole("listitem")).toHaveCount(0);
    expect(await saved(page, bravo)).toMatchObject({ bridges: bravoBridge });

    const before = requests.length;
    let committedSettings: number | undefined;
    await page.route(
      `**${settingsPath(bravo)}`,
      async (route) => {
        committedSettings = (await route.fetch()).status();
        await route.abort("failed");
      },
      { times: 1 },
    );
    const bUpdate = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === settingsPath(bravo) && request.method() === "PUT",
    );
    await option.click();
    expect((await bUpdate).postDataJSON()).toEqual({ ...remainingSettings, alertSound: true });
    await expect(shared.getByRole("status")).toContainText("Could not confirm the save");
    await expect(option).toBeChecked();
    expect(committedSettings).toBe(200);
    expect(
      requests
        .slice(before)
        .filter(({ path }) => path === settingsPath(bravo))
        .map(({ method }) => method),
    ).toEqual(["PUT", "GET"]);

    await b.click();
    await page.getByRole("button", { name: "Switch to Test Pilot" }).click();
    await expect(a).toBeFocused();
    await expect(option).toBeChecked();
    expect(await saved(page, alpha)).toMatchObject({ bridges: alphaBridge });
  } finally {
    release.open();
  }
  await finished.promise;
  expect(await saved(page, alpha)).toMatchObject({ bridges: alphaBridge });
  await expect(bridges.getByRole("status")).not.toContainText("Jump bridges synced");
  expect((await sessionCookie(page)) === initialCookie).toBe(true);
  const allowed = [
    "/api/auth/login",
    "/api/auth/callback",
    "/api/v1/sessions/current",
    "/api/v1/sessions/current/characters",
    selectPath,
    ...[alpha, bravo].flatMap((id) => [
      settingsPath(id),
      syncPath(id),
      `/api/v1/characters/${String(id)}/jump-bridges`,
      `/api/v1/characters/${String(id)}/location`,
    ]),
  ];
  expect(requests.filter(({ path }) => !allowed.includes(path))).toEqual([]);
  expect(
    requests.filter(({ path, method }) => path.endsWith("/jump-bridges") && method !== "GET"),
  ).toEqual([]);
});
