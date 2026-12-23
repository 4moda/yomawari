import { expect, test, type Page } from "@playwright/test";
import { logIn } from "./support/log-in";
import { logOut } from "./support/log-out";

const switchPath = "/api/v1/sessions/current/active-character";
const switchFixture = process.env["YOMAWARI_E2E_ACCOUNT_SWITCH"] === "1";
const latestSnapshotFixture = process.env["YOMAWARI_E2E_ACCOUNT_LATEST_SNAPSHOT"] === "1";
const staticUniverseFixture = process.env["YOMAWARI_E2E_ACCOUNT_STATIC_UNIVERSE"] === "1";
const onlineRosterFixture = process.env["YOMAWARI_E2E_ACCOUNT_ONLINE_ROSTER"] === "1";
const preferencesFixture = process.env["YOMAWARI_E2E_ACCOUNT_PREFERENCES"] === "1";
const rosterFixture = process.env["YOMAWARI_E2E_ACCOUNT_ROSTER"] === "1";

async function keepRequestsLocal(page: Page, baseURL: string | undefined) {
  if (!baseURL) throw new Error("Expected the isolated local E2E origin");
  const localOrigin = new URL(baseURL).origin;
  // The actual roster/SSO paths use the local test server; no public portrait requests.
  await page
    .context()
    .route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === localOrigin ? route.continue() : route.abort(),
    );
}

test("adds a character through local fake SSO and keeps the original character active", async ({
  page,
  baseURL,
}) => {
  test.skip(!rosterFixture || switchFixture, "Requires the opt-in local fake SSO server");
  await keepRequestsLocal(page, baseURL);
  await page.route("https://images.evetech.net/characters/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#37516a"/><circle cx="16" cy="11" r="5" fill="#a9bfd1"/><path d="M5 32a11 11 0 0 1 22 0" fill="#a9bfd1"/></svg>',
    }),
  );
  const switchRequests: string[] = [];
  page.on("request", (request) => {
    if (isSelect(request.url())) switchRequests.push(request.method());
  });
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();

  const portrait = page.getByLabel("Characters: Test Pilot", { exact: true });
  const settings = page.getByRole("link", { name: "Settings", exact: true });
  const add = page.getByRole("button", { name: "Add character", exact: true });
  const logout = page.getByRole("button", { name: "Log out", exact: true });
  await expect(portrait).toHaveText("");
  await expect(portrait).toHaveCSS("width", "28px");
  await expect(settings).toBeVisible();
  await expect(logout).not.toBeVisible();
  await portrait.focus();
  await page.keyboard.press("Enter");
  const list = page.getByRole("list", { name: "Characters" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByText("Current", { exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(add).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(logout).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).not.toBeVisible();
  await expect(portrait).toBeFocused();
  await page.keyboard.press("Enter");

  const reload = page.waitForEvent(
    "framenavigated",
    (frame) => frame === page.mainFrame() && new URL(frame.url()).pathname === "/",
  );
  await page.getByRole("button", { name: "Add character" }).click();
  await reload;
  await expect(portrait).toHaveAccessibleName("Characters: Test Pilot");
  await portrait.focus();
  await page.keyboard.press("Enter");
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByRole("listitem").first()).toContainText("Test Pilot");
  await expect(list.locator("img")).toHaveCount(2);
  const panel = portrait.locator("..").locator(":scope > div");
  await expect(panel).toHaveCSS("background-color", "rgb(24, 32, 42)");
  await expect(panel).toHaveScreenshot("account-menu.png", { maxDiffPixels: 16 });
  await expect(list.getByRole("listitem").filter({ hasText: "Test Pilot" })).toContainText(
    "Current",
  );
  await expect(list.getByRole("listitem").filter({ hasText: "Second Pilot" })).not.toContainText(
    "Current",
  );

  await page.keyboard.press("Escape");
  await expect(list).not.toBeVisible();
  await expect(portrait).toBeFocused();
  await page.setViewportSize({ width: 420, height: 740 });
  await page.keyboard.press("Enter");
  await expect(list.getByText("Second Pilot", { exact: true })).toBeInViewport();
  await expect(list.getByRole("button", { name: /switch/i })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Local character switch preview" })).toHaveCount(
    0,
  );
  await page.getByRole("banner").click({ position: { x: 4, y: 4 } });
  await expect(list).not.toBeVisible();
  await settings.click();
  await expect(page).toHaveURL(/#\/settings$/);
  expect(switchRequests).toEqual([]);
});

test("default header logs in and out without exposing or fetching a roster", async ({
  page,
  baseURL,
}) => {
  test.skip(rosterFixture || switchFixture, "Exercises the default server");
  await keepRequestsLocal(page, baseURL);
  const rosterRequests: string[] = [];
  page.on("request", (request) => {
    if (
      ["/api/v1/sessions/current/characters", switchPath].includes(new URL(request.url()).pathname)
    )
      rosterRequests.push(request.method());
  });
  // The login below shows the map only to a pilot who accepted the terms, which the server keeps
  // between tests: accept them here, not to depend on which tests ran before.
  await logIn(page);
  await page.context().clearCookies();
  await page.goto("/");
  const login = page.getByRole("link", { name: /log in/i });
  await login.click();
  await expect(page.getByRole("banner")).toContainText("Test Pilot");
  await expect(page.getByRole("button", { name: /switch to/i })).toHaveCount(0);
  await logOut(page);
  await expect(login).toBeFocused();
  expect(rosterRequests).toEqual([]);
});

async function addSecond(page: Page) {
  const reload = page.waitForEvent(
    "framenavigated",
    (frame) => frame === page.mainFrame() && new URL(frame.url()).pathname === "/",
  );
  await page.getByRole("button", { name: "Add character" }).click();
  await reload;
}

function isSelect(url: string) {
  return new URL(url).pathname === switchPath;
}

async function currentCookie(page: Page) {
  const cookie = (await page.context().cookies()).find(({ name }) => name === "yomawari_session");
  if (!cookie || !cookie.httpOnly) throw new Error("Expected the HttpOnly fixture session cookie");
  return cookie.value;
}

function pilotFeed(page: Page) {
  const feed = page.getByRole("region", { name: "Recent reports" });
  return {
    rows: feed.getByRole("button", { name: /on the map$/ }),
    jumpLabels: feed.getByText(/^\d+ jumps? /),
    distance: feed.getByRole("combobox", { name: "Distance" }),
    sort: feed.getByRole("combobox", { name: "Sort" }),
  };
}

async function expectNoPilotLocation(page: Page) {
  const feed = pilotFeed(page);
  await expect(page.getByTestId("pilot-marker")).toHaveCount(0);
  await expect(page.getByText("Location source: ESI", { exact: false })).toHaveCount(0);
  await expect(feed.distance).toBeDisabled();
  await expect(feed.jumpLabels).toHaveCount(0);
  await expect(feed.sort).toHaveValue("newest");
  await expect(feed.rows).toHaveText(["East Spur", "West Haven", "Central Relay"]);
}

async function setVisibility(page: Page, visibility: "hidden" | "visible") {
  // The headed page emits its native visibility event handler deterministically, even for browsers
  // configured not to suppress background pages. Underlying auth/location requests are real TCP.
  await page.evaluate((state) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visibility);
}

test("switches the actual fixture identity and Location without changing the browser session", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture || preferencesFixture || staticUniverseFixture,
    "Requires the isolated switch-only fixture",
  );
  await keepRequestsLocal(page, baseURL);
  const apiPaths = new Set<string>();
  const staticRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/") || path.startsWith("/killmails/")) apiPaths.add(path);
    if (path === "/data/universe.json") staticRequests.push(path);
  });
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const alpha = page.getByLabel("Characters: Test Pilot");
  const bravo = page.getByLabel("Characters: Second Pilot");
  await expect(page.getByRole("heading", { name: "Local character switch preview" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Shared Settings preview" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Ansiblex jump bridges" })).toHaveCount(0);
  await expect(page.getByText("Current location: system 30000142")).toBeVisible();
  const marker = page.getByTestId("pilot-marker");
  const feed = pilotFeed(page);
  await expect(marker).toHaveText(/Test Pilot/);
  await expect(marker).toHaveAttribute("transform", "translate(346 443)");
  await expect(marker).toBeInViewport();
  await expect(feed.rows).toHaveText(["West Haven", "Central Relay", "East Spur"]);
  await feed.distance.selectOption("1");
  await expect(feed.rows).toHaveText(["West Haven"]);
  const browserSession = await currentCookie(page);
  await alpha.click();
  await addSecond(page);
  await expect(alpha).toBeVisible();
  await alpha.focus();
  await page.keyboard.press("Enter");
  const toBravo = page.getByRole("button", { name: "Switch to Second Pilot" });
  await expect(toBravo).toBeVisible();
  let release: () => void = () => {
    throw new Error("Switch request not ready");
  };
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/v1/sessions/current/active-character",
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  const posted = page.waitForRequest((request) => isSelect(request.url()));
  await toBravo.click();
  try {
    const request = await posted;
    expect(request.postDataJSON()).toEqual({ characterId: 90000002, generation: 0 });
    await expect(page.getByText("Checking the selected character’s location…")).toBeVisible();
    await expect(page.getByText("Current location: system 30000142")).toHaveCount(0);
    await expectNoPilotLocation(page);
  } finally {
    release();
  }
  await expect(bravo).toBeFocused();
  await expect(page.getByText("Current location: system 30002187")).toBeVisible();
  await expect(marker).toHaveText(/Second Pilot/);
  await expect(marker).toHaveAttribute("transform", "translate(602 410)");
  await expect(marker).toBeInViewport();
  await expect(feed.distance).toHaveValue("1");
  await expect(feed.rows).toHaveText(["East Spur", "Central Relay"]);
  expect((await currentCookie(page)) === browserSession).toBe(true);
  await page.keyboard.press("Enter");
  expect(
    await page.getByRole("listitem").filter({ hasText: "Second Pilot" }).innerText(),
  ).toContain("Current");
  await page.getByRole("button", { name: "Switch to Test Pilot" }).click();
  await expect(alpha).toBeFocused();
  await expect(page.getByText("Current location: system 30000142")).toBeVisible();
  await expect(marker).toHaveText(/Test Pilot/);
  await expect(marker).toHaveAttribute("transform", "translate(346 443)");
  await expect(marker).toBeInViewport();
  await expect(feed.distance).toHaveValue("1");
  await expect(feed.rows).toHaveText(["West Haven"]);
  expect((await currentCookie(page)) === browserSession).toBe(true);
  expect(staticRequests).toEqual([]);
  expect(
    [...apiPaths].every((path) =>
      [
        "/api/auth/login",
        "/api/auth/callback",
        "/api/v1/sessions/current",
        "/api/v1/sessions/current/characters",
        switchPath,
        "/api/v1/characters/90000001/location",
        "/api/v1/characters/90000002/location",
      ].includes(path),
    ),
  ).toBe(true);
});

test("reloads an authoritative generation after a real 409 and waits for an explicit retry", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture || preferencesFixture || staticUniverseFixture,
    "Requires the isolated switch-only fixture",
  );
  await keepRequestsLocal(page, baseURL);
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const alpha = page.getByLabel("Characters: Test Pilot");
  await alpha.click();
  await addSecond(page);
  await expect(page.getByText("Current location: system 30000142")).toBeVisible();
  // Another document sharing the HttpOnly cookie can select B then A. This page still holds g=0.
  const origin = new URL(page.url()).origin;
  for (const [characterId, generation] of [
    [90000002, 0],
    [90000001, 1],
  ] as const) {
    const response = await page.request.post(switchPath, {
      headers: { Origin: origin },
      data: { characterId, generation },
    });
    expect(response.status()).toBe(204);
  }
  const attempted: unknown[] = [];
  page.on("request", (request) => {
    if (isSelect(request.url())) attempted.push(request.postDataJSON());
  });
  await alpha.click();
  const rejected = page.waitForResponse((response) => isSelect(response.url()));
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  expect((await rejected).status()).toBe(409);
  await expect(page.getByRole("alert")).toContainText("Select a character again to retry");
  await expect(alpha).toBeFocused();
  await expect(page.getByText("Current location: system 30000142")).toBeVisible();
  expect(attempted).toEqual([{ characterId: 90000002, generation: 0 }]);
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(page.getByLabel("Characters: Second Pilot")).toBeFocused();
  await expect(page.getByText("Current location: system 30002187")).toBeVisible();
  expect(attempted).toEqual([
    { characterId: 90000002, generation: 0 },
    { characterId: 90000002, generation: 2 },
  ]);
});

test("reconciles a lost switch response without requesting the old location again", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture || preferencesFixture || staticUniverseFixture,
    "Requires the isolated switch-only fixture",
  );
  await keepRequestsLocal(page, baseURL);
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const alpha = page.getByLabel("Characters: Test Pilot");
  await alpha.click();
  await addSecond(page);
  await expect(page.getByText("Current location: system 30000142")).toBeVisible();
  const browserSession = await currentCookie(page);
  let serverStatus: number | undefined;
  let oldLocationRequests = 0;
  let switchRequests = 0;
  page.on("request", (request) => {
    if (isSelect(request.url())) switchRequests += 1;
    if (new URL(request.url()).pathname === "/api/v1/characters/90000001/location")
      oldLocationRequests += 1;
  });
  await page.route(
    "**/api/v1/sessions/current/active-character",
    async (route) => {
      serverStatus = (await route.fetch()).status();
      await route.abort("failed");
    },
    { times: 1 },
  );
  await alpha.click();
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(page.getByRole("alert")).toContainText("Could not confirm the switch");
  await expect(page.getByLabel("Characters: Second Pilot")).toBeFocused();
  await expect(page.getByText("Current location: system 30002187")).toBeVisible();
  await expect(page.getByText("Current location: system 30000142")).toHaveCount(0);
  expect(serverStatus).toBe(204);
  expect(oldLocationRequests).toBe(0);
  expect(switchRequests).toBe(1);
  expect((await currentCookie(page)) === browserSession).toBe(true);
});

test("clears Map and distance on visibility return and ignores a delayed old character response", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture || preferencesFixture || staticUniverseFixture,
    "Requires the isolated switch-only fixture",
  );
  await keepRequestsLocal(page, baseURL);
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const alpha = page.getByLabel("Characters: Test Pilot");
  await alpha.click();
  await addSecond(page);
  const marker = page.getByTestId("pilot-marker");
  const feed = pilotFeed(page);
  await expect(marker).toHaveText(/Test Pilot/);
  await feed.distance.selectOption("1");
  await expect(feed.rows).toHaveText(["West Haven"]);
  const browserSession = await currentCookie(page);

  let release = () => {};
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let ready = () => {};
  const received = new Promise<void>((resolve) => {
    ready = resolve;
  });
  let finishOld = () => {};
  const oldFinished = new Promise<void>((resolve) => {
    finishOld = resolve;
  });
  let oldStatus: number | undefined;
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/sessions/current" || path.endsWith("/location")) requests.push(path);
  });
  await page.route(
    "**/api/v1/characters/90000001/location",
    async (route) => {
      const response = await route.fetch();
      oldStatus = response.status();
      ready();
      await delayed;
      // A navigation may cancel the held request; either outcome must not restore the old marker.
      await route.fulfill({ response }).catch(() => {});
      finishOld();
    },
    { times: 1 },
  );

  try {
    await setVisibility(page, "hidden");
    await expectNoPilotLocation(page);
    await setVisibility(page, "visible");
    await received;
    expect(oldStatus).toBe(200);
    expect(requests.slice(0, 2)).toEqual([
      "/api/v1/sessions/current",
      "/api/v1/characters/90000001/location",
    ]);
    await expectNoPilotLocation(page);

    // Simulate a second document using the same cookie while this tab's earlier response waits.
    const origin = new URL(page.url()).origin;
    const changed = await page.request.post(switchPath, {
      headers: { Origin: origin },
      data: { characterId: 90000002, generation: 0 },
    });
    expect(changed.status()).toBe(204);
    await setVisibility(page, "hidden");
    await setVisibility(page, "visible");
    await expect(page.getByLabel("Characters: Second Pilot")).toBeVisible();
    await expect(marker).toHaveText(/Second Pilot/);
    await expect(marker).toHaveAttribute("transform", "translate(602 410)");
    await expect(marker).toBeInViewport();
    await expect(feed.distance).toHaveValue("1");
    await expect(feed.rows).toHaveText(["East Spur", "Central Relay"]);
  } finally {
    release();
  }

  await oldFinished;
  await expect(marker).not.toHaveText(/Test Pilot/);
  expect((await currentCookie(page)) === browserSession).toBe(true);
});

test("uses the real static universe with guarded fixture locations, not a Feed", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture ||
      !staticUniverseFixture ||
      preferencesFixture ||
      latestSnapshotFixture ||
      onlineRosterFixture,
    "Requires the isolated static-universe switch fixture",
  );
  await keepRequestsLocal(page, baseURL);
  const apiPaths = new Set<string>();
  const sockets: string[] = [];
  page.on("websocket", (socket) => sockets.push(socket.url()));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/") || path.startsWith("/killmails/") || path.startsWith("/data/"))
      apiPaths.add(path);
  });
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("yomawari.map-view", '{"k":3,"x":10,"y":20}');
  });
  const universe = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/data/universe.json",
  );
  await page.getByRole("link", { name: /log in/i }).click();
  expect((await universe).ok()).toBe(true);
  const alpha = page.getByLabel("Characters: Test Pilot");
  const bravo = page.getByLabel("Characters: Second Pilot");
  const marker = page.getByTestId("pilot-marker");
  await expect(page.getByText("Current location: Jita")).toBeVisible();
  await expect(marker).toHaveText(/Test Pilot/);
  await expect(marker).toHaveAttribute("transform", "translate(4853.4 3322.5)");
  await expect(marker).toBeInViewport();
  await expect(page.getByText(/Feed, standings and Intel are not available/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent reports" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Unclassified latest reports" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Shared Settings preview" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Ansiblex jump bridges" })).toHaveCount(0);
  const cookie = await currentCookie(page);
  await alpha.click();
  await addSecond(page);
  await alpha.click();
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(bravo).toBeFocused();
  await expect(page.getByText("Current location: Amarr")).toBeVisible();
  await expect(marker).toHaveText(/Second Pilot/);
  await expect(marker).toHaveAttribute("transform", "translate(4527.7 5423.5)");
  await expect(marker).toBeInViewport();

  let release = () => {};
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let ready = () => {};
  const received = new Promise<void>((resolve) => {
    ready = resolve;
  });
  let finish = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let oldStatus: number | undefined;
  await page.route(
    "**/api/v1/characters/90000002/location",
    async (route) => {
      const response = await route.fetch();
      oldStatus = response.status();
      ready();
      await delayed;
      await route.fulfill({ response }).catch(() => {});
      finish();
    },
    { times: 1 },
  );

  try {
    await setVisibility(page, "hidden");
    await expect(marker).toHaveCount(0);
    await expect(page.getByText("Current location: Amarr")).toHaveCount(0);
    await setVisibility(page, "visible");
    await received;
    expect(oldStatus).toBe(200);
    await expect(marker).toHaveCount(0);
    await bravo.click();
    await page.getByRole("button", { name: "Switch to Test Pilot" }).click();
    await expect(alpha).toBeFocused();
    await expect(page.getByText("Current location: Jita")).toBeVisible();
    await expect(marker).toHaveText(/Test Pilot/);
    await expect(marker).toBeInViewport();
  } finally {
    release();
  }
  await finished;
  await expect(page.getByText("Current location: Amarr")).toHaveCount(0);
  await expect(marker).toHaveText(/Test Pilot/);

  await page.route("**/api/v1/characters/90000001/location", (route) => route.abort("failed"), {
    times: 1,
  });
  await setVisibility(page, "hidden");
  await setVisibility(page, "visible");
  await expect(page.getByText("Could not load the selected character’s location.")).toBeVisible();
  await expect(marker).toHaveCount(0);
  await expect(page.getByText("Current location: Jita")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Recent reports" })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("yomawari.map-view"))).toBe(
    '{"k":3,"x":10,"y":20}',
  );
  expect((await currentCookie(page)) === cookie).toBe(true);
  expect(sockets).toEqual([]);
  expect([...apiPaths].sort()).toEqual([
    "/api/auth/callback",
    "/api/auth/login",
    "/api/v1/characters/90000001/location",
    "/api/v1/characters/90000002/location",
    "/api/v1/sessions/current",
    switchPath,
    "/api/v1/sessions/current/characters",
    "/data/universe.json",
  ]);
});

const latestPath = "/killmails/v1/latest.json";

async function holdSnapshot(page: Page) {
  // Hold the genuine server response after decoding its body. Browser cancellation/cache
  // coalescing must not decide which synthetic delay gets released for two identical URLs.
  const gate = await page.evaluateHandle((path) => {
    let received: (status: number) => void = () => {};
    let release = () => {};
    let finish = () => {};
    const ready = new Promise<number>((resolve) => {
      received = resolve;
    });
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (input !== path) return fetch(input, options);
      window.fetch = fetch;
      const response = await fetch(input, options);
      const read = response.json.bind(response);
      response.json = async () => {
        const body: unknown = await read();
        received(response.status);
        await delayed;
        finish();
        return body;
      };
      return response;
    };
    return { ready, release, finished };
  }, latestPath);
  return {
    ready: async () => {
      expect(await gate.evaluate(({ ready }) => ready)).toBe(200);
    },
    release: () =>
      gate.evaluate(({ release }) => {
        release();
      }),
    finished: () => gate.evaluate(({ finished }) => finished),
  };
}

test("shows unclassified SQLite snapshots with selected-character gate distances only", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture ||
      !staticUniverseFixture ||
      !latestSnapshotFixture ||
      preferencesFixture ||
      onlineRosterFixture,
    "Requires the isolated static-map and snapshot fixture",
  );
  await keepRequestsLocal(page, baseURL);
  const calls: string[] = [];
  const sockets: string[] = [];
  page.on("websocket", (socket) => sockets.push(socket.url()));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/") || path.startsWith("/killmails/") || path.startsWith("/data/"))
      calls.push(path);
  });
  const requests = () => calls.filter((path) => path === latestPath).length;
  const feed = page.getByRole("region", { name: "Unclassified latest reports" });
  const rows = feed.getByRole("listitem");
  const row = (name: string) => rows.filter({ hasText: new RegExp(name) });
  const alpha = page.getByLabel("Characters: Test Pilot");
  const bravo = page.getByLabel("Characters: Second Pilot");
  const refresh = async () => {
    await setVisibility(page, "hidden");
    await expect(rows).toHaveCount(0);
    await setVisibility(page, "visible");
  };
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  await expect(row("Jita")).toContainText("0 gate jumps");
  await expect(row("Amarr")).toContainText("11 gate jumps");
  await expect(rows).toHaveText([/^Jita/, /^Amarr/]);
  expect(requests()).toBe(1);
  const session = await currentCookie(page);
  await expect(feed.getByText(/Synthetic participant not for display/)).toHaveCount(0);

  await alpha.click();
  await addSecond(page);
  await expect(row("Jita")).toContainText("0 gate jumps");
  expect(requests()).toBe(2);
  await page.route("**/api/v1/characters/90000002/location", (route) => route.abort("failed"), {
    times: 1,
  });
  await alpha.click();
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(bravo).toBeFocused();
  await expect(page.getByText("Could not load the selected character’s location.")).toBeVisible();
  await expect(rows).toHaveText([/^Jita/, /^Amarr/]);
  await expect(feed.getByText(/gate jumps?/)).toHaveCount(0);
  expect(requests()).toBe(3);

  await refresh();
  await expect(row("Jita")).toContainText("11 gate jumps");
  await expect(row("Amarr")).toContainText("0 gate jumps");
  expect(requests()).toBe(4);

  const olderEpoch = await holdSnapshot(page);
  try {
    await refresh();
    await olderEpoch.ready();
    await expect(rows).toHaveCount(0);
    const newerEpoch = await holdSnapshot(page);
    try {
      await refresh();
      await newerEpoch.ready();
      await olderEpoch.release();
      await olderEpoch.finished();
      await expect(feed.getByRole("status")).toHaveText("Loading the latest snapshot…");
      await expect(rows).toHaveCount(0);
    } finally {
      await newerEpoch.release();
    }
    await newerEpoch.finished();
    await expect(row("Amarr")).toContainText("0 gate jumps");
    expect(requests()).toBe(6);
  } finally {
    await olderEpoch.release();
  }

  await bravo.click();
  await page.getByRole("button", { name: "Switch to Test Pilot" }).click();
  await expect(row("Jita")).toContainText("0 gate jumps");
  await expect(row("Amarr")).toContainText("11 gate jumps");
  expect((await currentCookie(page)) === session).toBe(true);
  expect(requests()).toBe(7);

  await page.route("**" + latestPath, (route) => route.fulfill({ status: 403 }), { times: 1 });
  await refresh();
  await expect(feed.getByRole("status")).toHaveText("Could not load the latest snapshot.");
  await expect(rows).toHaveCount(0);
  expect(requests()).toBe(8);

  const heldLogout = await holdSnapshot(page);
  try {
    await refresh();
    await heldLogout.ready();
    await alpha.click();
    await page.getByRole("button", { name: "Log out", exact: true }).click();
    await expect(page.getByRole("link", { name: /log in/i })).toBeVisible();
  } finally {
    await heldLogout.release();
  }
  await heldLogout.finished();
  await expect(feed).toHaveCount(0);
  expect(requests()).toBe(9);
  expect(sockets).toEqual([]);
  expect([...new Set(calls)].sort()).toEqual([
    "/api/auth/callback",
    "/api/auth/login",
    "/api/v1/characters/90000001/location",
    "/api/v1/characters/90000002/location",
    "/api/v1/sessions/current",
    switchPath,
    "/api/v1/sessions/current/characters",
    "/data/universe.json",
    latestPath,
  ]);
});

test("keeps verified online roster icons through an in-place switch then removes lost proof", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture || !staticUniverseFixture || !onlineRosterFixture || latestSnapshotFixture,
    "Requires offline online-roster fixture",
  );
  await keepRequestsLocal(page, baseURL);
  await page.context().routeWebSocket("**/*", (socket) => socket.close());
  const onlinePath = "/api/v1/sessions/current/online-locations";
  const isOnlineRoster = (url: string) => new URL(url).pathname === onlinePath;
  let presenceRequests = 0;
  page.on("request", (request) => {
    if (isOnlineRoster(request.url())) presenceRequests += 1;
  });
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const marker = page.getByTestId("pilot-marker");
  await expect(marker).toHaveCount(1);
  await expect(marker.filter({ hasText: "Test Pilot" })).toHaveCount(1);
  await page.getByLabel("Characters: Test Pilot").click();
  await addSecond(page);
  await expect(marker).toHaveCount(2);
  await expect(marker.filter({ hasText: "Second Pilot" })).toHaveCount(1);
  const cookie = await currentCookie(page);
  presenceRequests = 0;
  const markerNode = await marker.filter({ hasText: "Test Pilot" }).elementHandle();

  await page.getByLabel("Characters: Test Pilot").click();
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(page.getByLabel("Characters: Second Pilot")).toBeFocused();
  await expect(page.getByText("Current location: Amarr")).toBeVisible();
  await expect(marker).toHaveCount(2);
  expect(await markerNode.evaluate((node) => node.isConnected)).toBe(true);
  expect(await currentCookie(page)).toBe(cookie);
  expect(presenceRequests).toBe(0);

  // Real fixture now reports the Second Pilot offline, despite selected Location still existing.
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(marker).toHaveCount(1);
  await expect(marker.filter({ hasText: "Test Pilot" })).toHaveCount(1);
  await expect(page.getByText("Current location: Amarr")).toBeVisible();

  await page.route(
    (url) => isOnlineRoster(url.href),
    (route) => route.abort(),
  );
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(marker).toHaveCount(0);
  await expect(page.getByText("Current location: Amarr")).toBeVisible();
  await page.getByLabel("Characters: Second Pilot").click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("link", { name: /log in/i })).toBeVisible();
  await expect(marker).toHaveCount(0);
});

test("browses the character Feed without switching the active character or refetching the snapshot", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture ||
      !staticUniverseFixture ||
      !onlineRosterFixture ||
      !latestSnapshotFixture ||
      !preferencesFixture,
    "Requires the combined isolated character Feed fixture",
  );
  await keepRequestsLocal(page, baseURL);
  await page.context().routeWebSocket("**/*", (socket) => socket.close());

  const calls: { path: string; method: string }[] = [];
  page.on("request", (request) => {
    calls.push({ path: new URL(request.url()).pathname, method: request.method() });
  });
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const alpha = page.getByLabel("Characters: Test Pilot");
  await alpha.click();
  await addSecond(page);

  const feed = page.getByRole("region", { name: "Unclassified latest reports" });
  const astro = page.getByRole("region", { name: "Ansiblex jump bridges" });
  const allTab = feed.getByRole("tab", { name: "All", exact: true });
  const alphaTab = feed.getByRole("tab", { name: "Test Pilot" });
  const bravoTab = feed.getByRole("tab", { name: "Second Pilot" });
  const rows = feed.getByRole("listitem");
  const distance = feed.getByRole("combobox", { name: "Distance" });
  await expect(allTab).toHaveAttribute("aria-selected", "true");
  await expect(rows).toHaveText([/^Jita/, /^Amarr/]);
  await expect(rows.filter({ hasText: /gate jump/ })).toHaveCount(0);
  await alphaTab.click();
  await expect(alphaTab).toHaveAttribute("aria-selected", "true");
  await expect(bravoTab).toHaveAttribute("aria-selected", "false");
  await expect(rows).toHaveText([/^Jita.*0 gate jumps/]);
  await expect(page.getByTestId("pilot-marker")).toHaveCount(2);
  await expect(astro).toBeVisible();

  const originalCookie = await currentCookie(page);
  const initialCount = calls.length;
  await alphaTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(bravoTab).toBeFocused();
  await expect(bravoTab).toHaveAttribute("aria-selected", "true");
  await expect(rows).toHaveText([/^Amarr.*0 gate jumps/]);
  await distance.selectOption("");
  await expect(rows).toHaveText([/^Amarr.*0 gate jumps/, /^Jita.*11 gate jumps/]);
  await distance.selectOption("1");
  await expect(rows).toHaveText([/^Amarr.*0 gate jumps/]);
  expect(calls.slice(initialCount).filter(({ path }) => path === latestPath)).toEqual([]);
  expect(calls.filter(({ path }) => path === switchPath)).toEqual([]);
  expect(calls.filter(({ path }) => path.startsWith("/api/v1/characters/90000002/"))).toEqual([]);
  expect(await currentCookie(page)).toBe(originalCookie);
  await expect(alpha).toBeVisible();
  await expect(page.getByText("Current location: Jita")).toBeVisible();
  await expect(astro).toBeVisible();

  // The next honest fake presence check reports B offline; B remains a Feed tab but loses distance.
  await setVisibility(page, "hidden");
  await expect(rows).toHaveCount(0);
  await setVisibility(page, "visible");
  await expect(bravoTab).toHaveAttribute("aria-selected", "true");
  await expect(distance).toBeDisabled();
  await expect(rows).toHaveText([/^Jita/, /^Amarr/]);
  await expect(rows.filter({ hasText: /gate jump/ })).toHaveCount(0);
  await expect(feed.getByText(/showing newest reports without distance/i)).toBeVisible();

  await bravoTab.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(alphaTab).toBeFocused();
  await expect(distance).toHaveValue("1");
  await expect(rows).toHaveText([/^Jita.*0 gate jumps/]);
  expect(calls.filter(({ path }) => path === switchPath)).toEqual([]);
});

for (const kind of ["Picture-in-Picture", "popup"] as const) {
  test(`moves the authenticated roster Feed to its own window and back: ${kind}`, async ({
    page,
    baseURL,
  }) => {
    test.skip(
      !switchFixture ||
        !staticUniverseFixture ||
        !onlineRosterFixture ||
        !latestSnapshotFixture ||
        !preferencesFixture,
      "Requires the combined isolated character Feed fixture",
    );
    await keepRequestsLocal(page, baseURL);
    await page.context().routeWebSocket("**/*", (socket) => socket.close());
    if (kind === "popup") {
      await page.addInitScript(() => {
        Object.defineProperty(window, "documentPictureInPicture", { value: undefined });
      });
    }
    const paths: string[] = [];
    page.on("request", (request) => {
      paths.push(new URL(request.url()).pathname);
    });
    await page.goto("/");
    await page.getByRole("link", { name: /log in/i }).click();
    await page.getByLabel("Characters: Test Pilot").click();
    await addSecond(page);
    const here = page.getByRole("region", { name: "Unclassified latest reports" });
    const all = here.getByRole("tab", { name: "All", exact: true });
    await expect(all).toHaveAttribute("aria-selected", "true");
    await expect(here.getByRole("listitem")).toHaveCount(2);
    const before = paths.filter((path) => path === latestPath).length;

    const trigger = page.getByRole("button", { name: "Open the feed in its own window" });
    const opened = page.context().waitForEvent("page");
    await trigger.click();
    const own = await opened;
    const feed = own.getByRole("region", { name: "Unclassified latest reports" });
    const alpha = feed.getByRole("tab", { name: "Test Pilot" });
    const bravo = feed.getByRole("tab", { name: "Second Pilot" });
    await expect(here).toHaveCount(0);
    await expect(feed.getByRole("listitem")).toHaveCount(2);
    await expect(own.locator("html")).toHaveCSS("background-color", "rgb(15, 20, 25)");
    expect(await own.evaluate(() => document.compatMode)).toBe("CSS1Compat");
    if (kind === "Picture-in-Picture") {
      expect(
        await page.evaluate(() =>
          Boolean(
            (window as Window & { documentPictureInPicture?: { window?: Window } })
              .documentPictureInPicture?.window,
          ),
        ),
      ).toBe(true);
    }
    await alpha.focus();
    await own.keyboard.press("ArrowRight");
    await expect(bravo).toBeFocused();
    await expect(bravo).toHaveAttribute("aria-selected", "true");

    await setVisibility(own, "visible");
    await setVisibility(page, "hidden");
    await expect(bravo).toHaveAttribute("aria-selected", "true");
    await expect(feed.getByRole("listitem")).toHaveCount(2);
    await expect(feed.getByRole("combobox", { name: "Distance" })).toBeDisabled();
    await expect(page.getByTestId("pilot-marker")).toHaveCount(0);
    expect(paths.filter((path) => path === latestPath)).toHaveLength(before);

    await setVisibility(own, "hidden");
    await expect(feed).toHaveCount(0);
    await setVisibility(own, "visible");
    await expect(bravo).toHaveAttribute("aria-selected", "true");
    await expect(feed.getByRole("listitem")).toHaveCount(2);
    expect(paths.filter((path) => path === latestPath)).toHaveLength(before + 1);

    await setVisibility(page, "visible");
    await own.getByRole("button", { name: "Show it here" }).click();
    await expect.poll(() => own.isClosed()).toBe(true);
    await expect(here.getByRole("tab", { name: "Second Pilot" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(trigger).toBeFocused();
    expect(paths.filter((path) => path === latestPath)).toHaveLength(before + 1);
    expect(paths).not.toContain(switchPath);

    const onLogout = page.context().waitForEvent("page");
    await trigger.click();
    const closeOnLogout = await onLogout;
    await page.getByLabel("Characters: Test Pilot").click();
    await page.getByRole("button", { name: "Log out", exact: true }).click();
    await expect.poll(() => closeOnLogout.isClosed()).toBe(true);
    await expect(page.getByRole("link", { name: /log in/i })).toBeVisible();
  });
}

test("chooses a verified online pilot to follow without changing the actor", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !switchFixture || !staticUniverseFixture || !onlineRosterFixture || !latestSnapshotFixture,
    "Requires the offline roster map and Feed fixture",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await keepRequestsLocal(page, baseURL);
  await page.context().routeWebSocket("**/*", (socket) => socket.close());
  const handle = "/api/v1/sessions/current/online-locations";
  let online: readonly { characterId: number; characterName: string; systemId: number }[] | null =
    null;
  await page.route(
    (url) => url.pathname === handle,
    (route) =>
      online === null
        ? route.fallback()
        : route.fulfill({
            json: { observedAt: new Date().toISOString(), markers: online },
          }),
  );
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  const marker = page.getByTestId("pilot-marker");
  const follow = page.getByRole("button", { name: "Follow", exact: true });
  const stop = page.getByRole("button", { name: "Stop following" });
  const choose = page.getByRole("group", { name: "Choose a character to follow" });
  const map = page.getByRole("img", { name: "Universe map" });
  const layer = map.locator("g").first();
  await expect(marker).toHaveCount(1);
  await follow.click();
  await expect(page.getByText("Following Test Pilot.", { exact: true })).toBeVisible();
  await expect(choose).toHaveCount(0);
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await stop.click();
  const stoppedAt = await layer.getAttribute("transform");
  await expect(layer).toHaveAttribute("transform", stoppedAt ?? "");

  await page.getByLabel("Characters: Test Pilot").click();
  await addSecond(page);
  await expect(marker).toHaveCount(2);
  const cookie = await currentCookie(page);
  await follow.click();
  await expect(choose.getByRole("button")).toHaveCount(2);
  await choose.getByRole("button", { name: "Second Pilot" }).click();
  await expect(page.getByText("Following Second Pilot.", { exact: true })).toBeVisible();
  await expect(page.getByText("Selected system: Amarr", { exact: true })).toBeVisible();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(page.getByLabel("Characters: Test Pilot")).toBeVisible();
  expect(await currentCookie(page)).toBe(cookie);
  await page.getByRole("tab", { name: "Second Pilot" }).click();
  await expect(page.getByText("Following Second Pilot.", { exact: true })).toBeVisible();

  const alpha = { characterId: 90000001, characterName: "Test Pilot", systemId: 30000142 };
  const bravo = { characterId: 90000002, characterName: "Second Pilot", systemId: 30002187 };
  const followedAt = await layer.getAttribute("transform");
  online = [alpha];
  await refresh();
  await expect(marker).toHaveCount(1);
  await expect(page.getByText(/Following Second Pilot is paused/)).toBeVisible();
  await expect(layer).toHaveAttribute("transform", followedAt ?? "");
  online = [alpha, { ...bravo, systemId: 30000144 }];
  await refresh();
  await expect(marker).toHaveCount(2);
  await expect(page.getByText("Selected system: Perimeter", { exact: true })).toBeVisible();

  await stop.click();
  await follow.click();
  await choose.getByRole("button", { name: "Test Pilot" }).click();
  await expect(page.getByText("Selected system: Jita", { exact: true })).toBeVisible();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  const label = await map.getByText("Perimeter", { exact: true }).boundingBox();
  if (label === null) throw new Error("Expected Perimeter label beside the followed location");
  await page.mouse.click(label.x + label.width / 2, label.y - 9);
  await expect(page.getByText("Selected system: Perimeter", { exact: true })).toBeVisible();
  await refresh();
  await expect(marker).toHaveCount(2);
  await expect(page.getByText("Selected system: Perimeter", { exact: true })).toBeVisible();
  const camera = await layer.getAttribute("transform");
  await page.getByLabel("Characters: Test Pilot").click();
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(page.getByLabel("Characters: Second Pilot")).toBeVisible();
  await expect(page.getByText("Following Test Pilot.", { exact: true })).toBeVisible();
  await expect(page.getByText("Selected system: Perimeter", { exact: true })).toBeVisible();
  await expect(layer).toHaveAttribute("transform", camera ?? "");
  await stop.click();
  online = [];
  await refresh();
  await expect(marker).toHaveCount(0);
  await expect(follow).toBeDisabled();
  await expect(
    page.getByText("No online character has a verified map location to follow."),
  ).toBeVisible();
});
