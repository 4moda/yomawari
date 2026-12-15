import { expect, test, type Locator, type Page } from "@playwright/test";

// A selected system asks for its statistics, killmails and sovereignty, which would reach ESI and
// zKillboard through the E2E server. Nothing happened anywhere, unless a test says otherwise.
test.beforeEach(async ({ page }) => {
  // Log in through the real API and Vite proxy, using the fake provider. Scenarios that need
  // another character can still return their own session and data through page.route.
  expect((await page.request.get("/api/auth/login")).ok()).toBe(true);
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );

  const observedAt = "2026-12-12T12:00:00.000Z";
  await page.route("**/api/v1/system-activities", (route) =>
    route.fulfill({ json: { systems: [], observedAt } }),
  );
  await page.route("**/api/activity/kills?*", (route) => {
    const systemId = Number(new URL(route.request().url()).searchParams.get("systemId"));
    return route.fulfill({
      json: { systemId, kills: [], missing: null, personalized: true, observedAt },
    });
  });
  await page.route("**/api/activity/recent-kills?*", (route) =>
    route.fulfill({
      json: {
        kills: [],
        records: [],
        recordsTruncated: false,
        since: "2026-12-12T11:30:00.000Z",
        truncated: false,
        personalized: true,
        observedAt,
      },
    }),
  );
  await page.route("**/api/intel/reports?*", (route) =>
    route.fulfill({ json: { reports: [], personalized: true, observedAt } }),
  );
  await page.route("**/api/v1/sovereignties", (route) =>
    route.fulfill({ json: { systems: [], personalized: false } }),
  );
  // A login mocked in the page is none to the server, whose 401 would mean that it has ended.
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "down" } } }),
  );
});

/** Opens the search by its button on the map, and gives its box. */
async function openSearch(page: Page) {
  await page.getByRole("button", { name: "Search systems" }).click();
  return page.getByLabel("Find a system");
}

test("the app page loads and the server answers through the /api proxy", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "yomawari" })).toBeVisible();

  const health = await page.request.get("/api/health");
  expect(await health.json()).toEqual({ status: "ok", version: "dev" });
  const universe = await page.request.get("/data/universe.json");
  expect(universe.headers()["content-type"]).toContain("application/json"); // not the HTML fallback

  // The map loads after the page: wait for it (its region names) before the screenshot.
  await expect(
    page.getByRole("img", { name: "Universe map" }).getByText("The Forge", { exact: true }),
  ).toBeVisible();
  // Nothing on the page depends on the time yet. Mask such parts here when they appear.
  await expect(page).toHaveScreenshot("app-page.png", { fullPage: true });
});

test("a logged-out visitor can read About and log in through the proxy", async ({ page }) => {
  await page.context().clearCookies();
  const me = await page.request.get("/api/v1/sessions/current");
  expect(await me.json()).toEqual({ loginAvailable: true, session: null });
  expect((await page.request.get("/api/v1/systems?name=Jita")).status()).toBe(401);

  await page.goto("/#/about");
  await expect(page.getByRole("heading", { name: "About and licences" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Universe map" })).toHaveCount(0);

  await page.goto("/");
  const login = page.getByRole("link", { name: "Log in with EVE Online" });
  await expect(login).toBeVisible();
  await login.click();
  await expect(page.getByRole("banner")).toContainText("Test Pilot");
  await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(login).toBeFocused();
  await expect(page.getByRole("img", { name: "Universe map" })).toHaveCount(0);
});

test("the login screen explains when SSO is not configured", async ({ page }) => {
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({ json: { loginAvailable: false, session: null } }),
  );
  await page.goto("/");
  await expect(page.getByText("EVE SSO is not configured.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Universe map" })).toHaveCount(0);
  await expect(page).toHaveScreenshot("sso-not-configured.png");
});

test("the header shows the logged-in character and logs out (server and CCP mocked)", async ({
  page,
}) => {
  // No real login: the browser's calls are answered here. The portrait would come from CCP's
  // image server, so a plain square stands in for it (and keeps the screenshot stable).
  let session: {
    characterId: number;
    characterName: string;
    scopes: string[];
    createdAt: string;
    expiresAt: string;
  } | null = {
    characterId: 91000001,
    characterName: "Some Pilot",
    scopes: [],
    createdAt: "2026-12-08T12:00:00.000Z",
    expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  };
  await page.route("**/api/v1/sessions/current", (route) => {
    if (route.request().method() === "DELETE") {
      session = null;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: { loginAvailable: true, session } });
  });
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );

  await page.goto("/?login=failed");
  // The failed-login message shows, and the address loses the parameter.
  await expect(page.getByRole("alert")).toHaveText(/The EVE Online login did not finish/);
  await expect(page).toHaveURL(/\/$/);
  const banner = page.getByRole("banner");
  await expect(banner.getByText("Some Pilot", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Universe map" }).getByText("The Forge", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => banner.locator("img").evaluate((img: HTMLImageElement) => img.complete))
    .toBe(true);
  await expect(page).toHaveScreenshot("login-failed-notice.png", { fullPage: true });
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  await expect(banner.locator("img")).toHaveAttribute(
    "src",
    "https://images.evetech.net/characters/91000001/portrait?size=32",
  );
  await expect(banner.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "#/settings",
  );
  await expect(page).toHaveScreenshot("header-logged-in.png", { fullPage: true });

  // Still one row (57 px) at the narrowest side-by-side width.
  await page.setViewportSize({ width: 800, height: 720 });
  expect((await banner.boundingBox())?.height).toBe(57);
  await page.setViewportSize({ width: 1280, height: 720 });

  await banner.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  await expect(banner.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(banner.getByText("Some Pilot", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toBeFocused();
  await page.mouse.move(0, 0); // off the link, which the click left hovered
  await expect(page).toHaveScreenshot("header-logged-out.png", { fullPage: true });
});

/** Where the map is on the screen: screen pixels per unit of the map, and what is in its middle. */
function onScreen(map: Locator) {
  return map.evaluate(async (svg: SVGSVGElement) => {
    // Two frames: the map has then taken a new size in (its ResizeObserver runs after layout).
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const matrix = svg.querySelector("g")?.getScreenCTM();
    if (!matrix) throw new Error("the map is not drawn");
    const { x, y, width, height } = svg.getBoundingClientRect();
    const middle = new DOMPoint(x + width / 2, y + height / 2).matrixTransform(matrix.inverse());
    return { scale: matrix.a, x: middle.x, y: middle.y };
  });
}

/** A resize neither zooms the map nor moves what is in its middle (to half a screen pixel). */
async function expectSameScale(map: Locator, before: Awaited<ReturnType<typeof onScreen>>) {
  await expect
    .poll(async () => {
      const now = await onScreen(map);
      const moved = Math.hypot(now.x - before.x, now.y - before.y) * before.scale;
      return Math.abs(now.scale / before.scale - 1) < 0.001 && moved < 0.5;
    })
    .toBe(true);
}

test("the universe map draws the whole universe and zooms with the buttons", async ({ page }) => {
  await page.goto("/");

  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map).toBeVisible();
  // One path of gates and one of dots per band, each with hundreds of segments or more.
  const lengths = await map
    .locator("path")
    .evaluateAll((paths) => paths.map((p) => (p.getAttribute("d") ?? "").split("M").length - 1));
  expect(lengths).toHaveLength(4);
  for (const count of lengths) expect(count).toBeGreaterThan(500);
  // Region names when zoomed out (decorative text over the picture).
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  // The map starts two zoom steps in from the whole universe.
  const layer = map.locator("g").first();
  await expect(layer).toHaveAttribute("transform", /scale\(2\.25\)$/);
  await expect(page).toHaveScreenshot("universe-map.png", { fullPage: true });

  // Three more presses (1.5x each, to about 7.6x) around the middle of the map: still region names
  // only. The zoom glides; the transform polls until it ends.
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  for (let i = 0; i < 3; i++) await zoomIn.click();
  await expect(layer).toHaveAttribute("transform", /scale\(7\.59375\)$/);
  await expect(map.getByText("Domain", { exact: true })).toBeVisible();
  await expect(map.getByText("Ashab", { exact: true })).toHaveCount(0);

  // The fourth (about 11.4x) passes 16 / 1.5: every system name in view, no region names.
  await zoomIn.click();
  await expect(layer).toHaveAttribute("transform", /scale\(11\.390625\)$/);
  await expect(map.getByText("Domain", { exact: true })).toHaveCount(0);
  await expect(map.getByText("Ashab", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("universe-map-zoomed.png", { fullPage: true });

  // The reset goes to 24x, around the middle of the view.
  await page.getByRole("button", { name: "Reset zoom" }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByText("Ashab", { exact: true })).toBeVisible();

  // One wheel notch is one press; the cursor grabs while the left button is held.
  const scale = async () =>
    Number(/scale\(([\d.]+)\)/.exec((await layer.getAttribute("transform")) ?? "")?.[1]);
  const box = await map.boundingBox();
  if (box === null) throw new Error("the map is not drawn");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -100);
  await expect.poll(scale).toBeCloseTo(36);
  // Over the zoom buttons (laid over the map) the wheel zooms the map too.
  await page.getByRole("button", { name: "Zoom in" }).hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(scale).toBeCloseTo(54);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const cursor = () => map.evaluate((svg) => getComputedStyle(svg).cursor);
  expect(await cursor()).toBe("grab");
  await page.mouse.down();
  expect(await cursor()).toBe("grabbing");
  // A drag, so the release is not a click that selects a system.
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2);
  await page.mouse.up();
  expect(await cursor()).toBe("grab");
});

test("the universe map finds a system with the search and selects a clicked one", async ({
  page,
}) => {
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map).toBeVisible();

  // The search is the keyboard path: it centres the map on the system at 24x, with a ring.
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByText("Jita", { exact: true })).toBeVisible();
  await expect(map.getByTestId("selected-ring").locator("circle")).toHaveCount(1);
  await expect(page).toHaveScreenshot("universe-map-picked.png", { fullPage: true });

  // Two presses out (24 / 1.5 / 1.5, about 10.7x) still name the systems.
  const layer = map.locator("g").first();
  const zoomOut = page.getByRole("button", { name: "Zoom out" });
  for (let i = 0; i < 2; i++) await zoomOut.click();
  await expect(layer).toHaveAttribute("transform", /scale\(10\.66666/);
  await expect(map.getByText("Jita", { exact: true })).toBeVisible();
  await expect(map.getByText("The Forge", { exact: true })).toHaveCount(0);
  await expect(page).toHaveScreenshot("universe-map-threshold.png", { fullPage: true });

  // Four presses in reach the deepest zoom, 54x: bigger dots, the ring around Jita's.
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  for (let i = 0; i < 4; i++) await zoomIn.click();
  await expect(layer).toHaveAttribute("transform", /scale\(54\)$/);
  await expect(map.getByText("Jita", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("universe-map-deep.png", { fullPage: true });

  // Back to 24x on Jita by the search.
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);

  // A click a few pixels from Perimeter's dot (its name hangs below it) selects it: the ring
  // moves there, and the zoom and the view stay.
  const name = await map.getByText("Perimeter", { exact: true }).boundingBox();
  if (name === null) throw new Error("Perimeter is not named");
  const before = await layer.getAttribute("transform");
  await page.mouse.click(name.x + name.width / 2 + 3, name.y - 3);
  await page.mouse.move(0, 0); // off the map: its mark would name Perimeter a second time
  await expect(map).toBeVisible();
  const ring = map.getByTestId("selected-ring").locator("circle");
  await expect(ring).toHaveCount(1);
  await expect(layer).toHaveAttribute("transform", before ?? "");
  const perimeter = await map.getByText("Perimeter", { exact: true }).boundingBox();
  const ringBox = await ring.boundingBox();
  if (perimeter === null || ringBox === null) throw new Error("Perimeter or the ring is not drawn");
  // The ring is centred on the dot, which is at the top middle of the name hanging below it.
  expect(
    Math.abs(ringBox.x + ringBox.width / 2 - (perimeter.x + perimeter.width / 2)),
  ).toBeLessThan(3);
  expect(Math.abs(ringBox.y + ringBox.height / 2 - perimeter.y)).toBeLessThan(6);
  await expect(page).toHaveScreenshot("universe-map-clicked.png", { fullPage: true });

  // With the dock closed, so that the map has its whole height for the drags below.
  await page.getByRole("button", { name: "Close the system dock" }).click();
  await expect(page.getByRole("region", { name: "Selected system" })).toHaveCount(0);
  // Back to 16x, where the drags below cross the margin within the mouse's reach.
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(16\)$/);

  // Systems in the 1-screen margin around the screen are already named as they are dragged in,
  // before the mouse is released, and crossing the margin refreshes names once mid-drag.
  const mapBox = await map.boundingBox();
  if (mapBox === null) throw new Error("the map is not drawn");
  const startX = mapBox.x + mapBox.width / 2;
  const startY = mapBox.y + mapBox.height - 20;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX, startY - Math.round(mapBox.height * 0.55), { steps: 10 });
  const kino = await map.getByText("Kino", { exact: true }).boundingBox();
  if (kino === null) throw new Error("Kino is not named mid-drag");
  expect(kino.y).toBeGreaterThanOrEqual(mapBox.y);
  expect(kino.y + kino.height).toBeLessThanOrEqual(mapBox.y + mapBox.height);
  // Drag past the 1-screen margin: a farther system (Gallant) enters and is named mid-drag.
  await page.mouse.move(startX, startY - Math.round(mapBox.height * 1.25), { steps: 10 });
  const gallant = await map.getByText("Gallant", { exact: true }).boundingBox();
  if (gallant === null) throw new Error("Gallant is not named after crossing the margin");
  expect(gallant.y).toBeGreaterThanOrEqual(mapBox.y);
  expect(gallant.y + gallant.height).toBeLessThanOrEqual(mapBox.y + mapBox.height);
  await page.mouse.up();
});

test("the universe map draws the logged-in user's Ansiblex jump bridges dashed (server mocked)", async ({
  page,
}) => {
  // Three bridges from Jita (the real ids): to Kisogo, Hirtamon and Ahtulaima.
  const jita = 30000142;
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
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({
      json: {
        bridges: [
          { from: 30000125, to: jita, kind: "jumpBridge" },
          { from: 30000133, to: jita, kind: "jumpBridge" },
          { from: 30000141, to: jita, kind: "jumpBridge" },
        ],
      },
    }),
  );
  // The portrait would come from CCP's image server; a plain square keeps the screenshot stable.
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map).toBeVisible();

  // The bridges are one more path in the lines layer, right after the gates and dashed.
  const layer = map.locator("g").first();
  const bridges = layer.locator("path").nth(1);
  await expect(bridges).toHaveClass(/jump-bridges/);
  await expect(layer.locator("path")).toHaveCount(5);
  const d = (await bridges.getAttribute("d")) ?? "";
  expect(d.split("M").length - 1).toBe(3);
  const style = await bridges.evaluate((path) => {
    const { strokeDasharray, vectorEffect } = getComputedStyle(path);
    return { strokeDasharray, vectorEffect };
  });
  expect(style.vectorEffect).toBe("non-scaling-stroke");
  expect(style.strokeDasharray).not.toBe("none");

  // Zoom to Jita by the search: the dashed lines run from its dot to the three systems.
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByText("Kisogo", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("universe-map-jump-bridges.png", { fullPage: true });
});

test("the universe map switches dot colour mode to sovereignty and back (server mocked)", async ({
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
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );

  // Build realistic mocked sovereignty relations across null-sec regions from the real universe file.
  const universeResponse = await page.request.get("/data/universe.json");
  const universe = (await universeResponse.json()) as {
    regions: { id: number; name: string }[];
    systems: { id: number; regionId: number; securityBand: string }[];
  };
  const relationByRegion = new Map<string, "friendly" | "hostile" | "neutral">([
    ["Delve", "friendly"],
    ["Querious", "friendly"],
    ["Period Basis", "friendly"],
    ["Fountain", "friendly"],
    ["Malpais", "hostile"],
    ["Oasa", "hostile"],
    ["Cobalt Edge", "hostile"],
    ["Etherium Reach", "hostile"],
    ["Insmother", "hostile"],
    ["Detorid", "hostile"],
    ["Providence", "neutral"],
    ["Catch", "neutral"],
    ["Pure Blind", "neutral"],
    ["Fade", "neutral"],
    ["Deklein", "neutral"],
    ["Branch", "neutral"],
    ["Tribute", "neutral"],
    ["Vale of the Silent", "neutral"],
    ["Tenerifis", "neutral"],
    ["Feythabolis", "neutral"],
    ["Paragon Soul", "neutral"],
  ]);
  const regionRelation = new Map<number, "friendly" | "hostile" | "neutral">();
  for (const region of universe.regions) {
    const relation = relationByRegion.get(region.name);
    if (relation !== undefined) regionRelation.set(region.id, relation);
  }
  const sovSystems = universe.systems.flatMap((system) => {
    if (system.securityBand !== "null") return [];
    const relation = regionRelation.get(system.regionId);
    return relation === undefined ? [] : [{ systemId: system.id, relation }];
  });

  let sovRequests = 0;
  await page.route("**/api/v1/sovereignties", (route) => {
    sovRequests += 1;
    return route.fulfill({ json: { systems: sovSystems, personalized: true } });
  });

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  const banner = page.getByRole("banner");
  await expect
    .poll(() => banner.locator("img").evaluate((img: HTMLImageElement) => img.complete))
    .toBe(true);

  const securityButton = page.getByRole("button", { name: "Security" });
  const sovereigntyButton = page.getByRole("button", { name: "Sovereignty" });
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(sovereigntyButton).toHaveAttribute("aria-pressed", "false");
  expect(sovRequests).toBe(0);

  await sovereigntyButton.click();
  await expect(sovereigntyButton).toHaveAttribute("aria-pressed", "true");
  await expect(securityButton).toHaveAttribute("aria-pressed", "false");

  const layer = map.locator("g").first();
  // One path of gates + four sovereignty dot paths (unheld, neutral, friendly, hostile).
  await expect(layer.locator("path")).toHaveCount(5);
  await expect
    .poll(async () => {
      const counts = await layer
        .locator("path")
        .evaluateAll((paths) =>
          paths.map((p) => (p.getAttribute("d") ?? "").split("M").length - 1),
        );
      return counts.length === 5 && counts.every((count) => count > 100);
    })
    .toBe(true);
  expect(sovRequests).toBe(1);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-sovereignty.png", { fullPage: true });

  // Switching back to Security restores the three security-band dot paths (4 total paths).
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(layer.locator("path")).toHaveCount(4);
});

test("the universe map switches dot colour mode to activity and back (server mocked)", async ({
  page,
}) => {
  // Build realistic mocked activity across regions from the real universe file:
  // busy trade/ratting hubs, hot border/low-sec skirmishes, and flashpoint warzones.
  const universeResponse = await page.request.get("/data/universe.json");
  const universe = (await universeResponse.json()) as {
    regions: { id: number; name: string }[];
    systems: { id: number; regionId: number; securityBand: string }[];
  };
  const regionNameById = new Map(universe.regions.map((r) => [r.id, r.name]));
  const busyRegions = new Set(["The Forge", "Domain", "Sinq Laison", "Heimatar", "Delve"]);
  const hotRegions = new Set(["Black Rise", "The Bleak Lands", "Metropolis", "Catch"]);
  const flashpointRegions = new Set(["Placid", "Syndicate", "Providence", "Fountain"]);

  const activitySystems = universe.systems.flatMap((system) => {
    if (system.securityBand === "wormhole") return [];
    const region = regionNameById.get(system.regionId);
    if (region === undefined) return [];
    if (flashpointRegions.has(region) && system.id % 3 === 0) {
      return [
        {
          systemId: system.id,
          shipJumps: 90,
          shipKills: 4,
          podKills: 2,
          npcKills: 10,
          recentKills: 2,
        },
      ];
    }
    if (hotRegions.has(region) && system.id % 2 === 0) {
      return [
        {
          systemId: system.id,
          shipJumps: 45,
          shipKills: 2,
          podKills: 0,
          npcKills: 5,
          recentKills: 0,
        },
      ];
    }
    if (busyRegions.has(region)) {
      return [
        {
          systemId: system.id,
          shipJumps: 80,
          shipKills: 0,
          podKills: 0,
          npcKills: 40,
          recentKills: 0,
        },
      ];
    }
    return [];
  });

  let activityRequests = 0;
  await page.route("**/api/v1/system-activities", (route) => {
    activityRequests += 1;
    return route.fulfill({
      json: { systems: activitySystems, observedAt: "2026-12-09T09:00:00.000Z" },
    });
  });

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();

  const securityButton = page.getByRole("button", { name: "Security" });
  const activityButton = page.getByRole("button", { name: "Activity" });
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(activityButton).toHaveAttribute("aria-pressed", "false");
  expect(activityRequests).toBe(0);

  await activityButton.click();
  await expect(activityButton).toHaveAttribute("aria-pressed", "true");
  await expect(securityButton).toHaveAttribute("aria-pressed", "false");

  const layer = map.locator("g").first();
  // One path of gates + four activity dot paths (quiet, busy, hot, flashpoint).
  await expect(layer.locator("path")).toHaveCount(5);
  await expect
    .poll(async () => {
      const counts = await layer
        .locator("path")
        .evaluateAll((paths) =>
          paths.map((p) => (p.getAttribute("d") ?? "").split("M").length - 1),
        );
      return counts.length === 5 && counts.every((count) => count > 50);
    })
    .toBe(true);
  expect(activityRequests).toBe(1);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-activity.png", { fullPage: true });

  // Switching back to Security restores the three security-band dot paths (4 total paths).
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(layer.locator("path")).toHaveCount(4);
});

test("the universe map switches dot colour mode to threats and draws active gang rings (server mocked)", async ({
  page,
}) => {
  // Three realistic active gangs in different regions with decreasing confidence (fresh -> aged):
  // Tama (Black Rise), Amamake (Heimatar), and 1DQ1-A (Delve).
  const universeResponse = await page.request.get("/data/universe.json");
  const universe = (await universeResponse.json()) as {
    systems: { id: number; name: string }[];
  };
  const idByName = new Map(universe.systems.map((s) => [s.name, s.id]));
  const tama = idByName.get("Tama") ?? 30002813;
  const amamake = idByName.get("Amamake") ?? 30002537;
  const delveHub = idByName.get("1DQ1-A") ?? 30004759;

  let threatRequests = 0;
  await page.route("**/api/threats/gangs", (route) => {
    threatRequests += 1;
    return route.fulfill({
      json: {
        gangs: [
          {
            id: "gang-tama",
            memberCount: 8,
            memberIds: [1, 2, 3, 4, 5, 6, 7, 8],
            lastSystemId: tama,
            lastSystemName: "Tama",
            lastSeenAt: "2026-12-09T09:30:00.000Z",
            lastSource: "killmail",
            capabilities: ["interdictor", "cyno"],
            confidence: 0.95,
            sightings: [
              {
                systemId: tama,
                systemName: "Tama",
                observedAt: "2026-12-09T09:30:00.000Z",
                source: "killmail",
              },
            ],
          },
          {
            id: "gang-amamake",
            memberCount: 5,
            memberIds: [11, 12, 13, 14, 15],
            lastSystemId: amamake,
            lastSystemName: "Amamake",
            lastSeenAt: "2026-12-09T08:50:00.000Z",
            lastSource: "killmail",
            capabilities: ["blackOps"],
            confidence: 0.65,
            sightings: [
              {
                systemId: amamake,
                systemName: "Amamake",
                observedAt: "2026-12-09T08:50:00.000Z",
                source: "killmail",
              },
            ],
          },
          {
            id: "gang-delve",
            memberCount: 4,
            memberIds: [21, 22, 23, 24],
            lastSystemId: delveHub,
            lastSystemName: "1DQ1-A",
            lastSeenAt: "2026-12-09T08:15:00.000Z",
            lastSource: "intel",
            capabilities: ["heavyInterdictor"],
            confidence: 0.35,
            sightings: [
              {
                systemId: delveHub,
                systemName: "1DQ1-A",
                observedAt: "2026-12-09T08:15:00.000Z",
                source: "intel",
              },
            ],
          },
        ],
        observedAt: "2026-12-09T09:35:00.000Z",
      },
    });
  });

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();

  const securityButton = page.getByRole("button", { name: "Security" });
  const threatsButton = page.getByRole("button", { name: "Threats" });
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(threatsButton).toHaveAttribute("aria-pressed", "false");
  expect(threatRequests).toBe(0);

  await threatsButton.click();
  await expect(threatsButton).toHaveAttribute("aria-pressed", "true");
  await expect(securityButton).toHaveAttribute("aria-pressed", "false");

  const layer = map.locator("g").first();
  // One path of gates + one dimmed base dot path, plus three active gang danger rings.
  await expect(layer.locator("path")).toHaveCount(2);
  await expect(layer.locator("[class*=gang-ring]")).toHaveCount(3);
  await expect(layer.locator("[class*=gang-intel]")).toHaveCount(1);
  expect(threatRequests).toBe(1);

  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-threats.png", { fullPage: true });

  // Switching back to Security removes gang markers and restores the 4 security paths.
  await securityButton.click();
  await expect(securityButton).toHaveAttribute("aria-pressed", "true");
  await expect(layer.locator("[class*=gang-ring]")).toHaveCount(0);
  await expect(layer.locator("path")).toHaveCount(4);
});

test("a J-space system found with the search shows a notice and clears the ring", async ({
  page,
}) => {
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.getByTestId("selected-ring").locator("circle")).toHaveCount(1);
  const layer = map.locator("g").first();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  const before = await layer.getAttribute("transform");

  // J-space is not on the universe map: a notice says so, the ring goes, the zoom stays.
  await (await openSearch(page)).fill("Thera");
  await page.getByRole("button", { name: /^Thera/ }).click();
  const notice = page.getByRole("banner").getByRole("alert");
  await expect(notice).toHaveText(/Wormhole space is not on the universe map\./);
  await expect(map.getByTestId("selected-ring").locator("circle")).toHaveCount(0);
  await expect(layer).toHaveAttribute("transform", before ?? "");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("universe-map-wormhole-notice.png", { fullPage: true });

  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("the header link opens the about page with the CCP notice and the licences, and back", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "About and licences" }).click();

  await expect(page).toHaveURL(/#\/about$/);
  await expect(page).toHaveTitle("About and licences – yomawari");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("About and licences");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(
    page.getByText("This project is not affiliated with CCP.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "EVE Developer License" })).toHaveAttribute(
    "href",
    "https://developers.eveonline.com/license-agreement",
  );
  await expect(page.getByText(/^Map data: SDE build \d+$/)).toBeVisible();
  await expect(page).toHaveScreenshot("about-page.png", { fullPage: true });

  // The build writes the licences of the bundled packages (Vite's build.license), React's among them.
  const licences = page.getByRole("link", { name: "third-party licences" });
  const file = await page.request.get((await licences.getAttribute("href")) ?? "");
  expect(file.headers()["content-type"]).toContain("text/plain");
  const text = await file.text();
  expect(text).toMatch(/^## react - \d+\.\d+\.\d+ \(MIT\)$/m);
  expect(text).toContain("Copyright (c) Meta Platforms, Inc. and affiliates.");

  await page.getByRole("link", { name: "Back to the map" }).click();
  await expect(page).toHaveTitle("yomawari");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("yomawari");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.getByRole("button", { name: "Search systems" })).toBeVisible();
});

test("the settings dialog edits and saves settings over the map (server mocked)", async ({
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

  let saved: unknown = null;
  let stored = {
    intelChannels: ["Existing Intel"],
    watchRange: 2,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
  };
  await page.route("**/api/v1/characters/*/settings", (route) => {
    if (route.request().method() === "PUT") {
      saved = route.request().postDataJSON();
      stored = saved as typeof stored;
      return route.fulfill({ json: stored });
    }
    return route.fulfill({ json: stored });
  });

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();

  // Zoom and select Jita so we can verify the map stays as it is behind the dialog.
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  const layer = map.locator("g").first();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByTestId("selected-ring").locator("circle")).toHaveCount(1);
  const before = await layer.getAttribute("transform");

  const link = page.getByRole("banner").getByRole("link", { name: "Settings" });
  await link.click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page).toHaveTitle("Settings – yomawari");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const close = dialog.getByRole("button", { name: "Close settings" });
  await expect(close).toBeFocused(); // the browser moved the focus in
  await expect(map).toBeVisible();
  await expect(dialog.getByText("Existing Intel", { exact: true })).toBeVisible();

  const channelInput = dialog.getByLabel("Add an intel channel");
  await channelInput.fill("Delve Intel");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await channelInput.fill("Querious Intel");
  await channelInput.press("Enter");
  await dialog.getByRole("button", { name: "Remove Existing Intel" }).click();

  // With unsaved edits, a click beside the dialog leaves it open.
  await page.mouse.click(20, 360);
  await expect(dialog).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-page.png");

  await dialog.getByRole("button", { name: "Reports" }).click();
  await dialog.getByLabel("Watch range").selectOption("5");
  await dialog.getByLabel("Report duration").selectOption("30");
  await dialog.getByRole("button", { name: "Alerts" }).click();
  await expect(dialog.getByLabel("Alert distance")).toHaveValue("5");
  await expect(dialog.getByLabel("Play alert sounds")).toBeChecked();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-alerts.png");
  await dialog.getByRole("button", { name: "General" }).click();
  await expect(dialog.getByLabel("Language")).toHaveValue("en");
  await dialog.getByRole("button", { name: "Reports" }).click();

  await dialog.getByRole("button", { name: "Save settings" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Settings saved.");
  // The focus stays on the button through the save.
  await expect(dialog.getByRole("button", { name: "Save settings" })).toBeFocused();
  expect(saved).toEqual({
    intelChannels: ["Delve Intel", "Querious Intel"],
    watchRange: 5,
    locale: "en",
    reportMinutes: 30,
    alertJumps: 5,
    alertSound: true,
  });
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-reports.png");

  // In a narrow window the categories are a row above the content.
  await page.setViewportSize({ width: 420, height: 640 });
  await dialog.getByRole("button", { name: "Intel" }).click();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("settings-narrow.png");
  await page.setViewportSize({ width: 1280, height: 720 });

  // Each way of closing goes back to the map as it was, with the focus on the link again.
  const closed = async () => {
    await expect(dialog).toBeHidden();
    await expect(page).toHaveTitle("yomawari");
    await expect(page).toHaveURL(/#\/$|:4173\/$/);
    await expect(link).toBeFocused();
  };
  // A press on the backdrop released inside the dialog does not close it.
  await page.mouse.move(20, 360);
  await page.mouse.down();
  await page.mouse.move(640, 360);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.mouse.click(20, 360); // saved, so the backdrop closes it
  await closed();
  await link.click();
  await close.click();
  await closed();
  await link.click();
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await closed();
  await link.click();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await closed();

  // Closing went back in the history: going back once more does not open it again.
  await page.goForward();
  await expect(dialog).toBeVisible();
  await close.click();
  await closed();

  await expect(layer).toHaveAttribute("transform", before ?? "");
  await expect(map.getByTestId("selected-ring").locator("circle")).toHaveCount(1);
  // The saved duration holds on the map at once, without a reload.
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText("30 min");

  // A reload opens the dialog again, and closing it stays on the site.
  await link.click();
  await page.reload();
  await expect(dialog).toBeVisible();
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/$|:4173\/$/);

  // Opened by its address, moved to the map by hand, back to the settings: there is no map to
  // go back to from there, so closing must not leave the site.
  await page.goto("about:blank");
  await page.goto("/#/settings");
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/";
  });
  await expect(dialog).toBeHidden();
  await page.goBack();
  await expect(dialog).toBeVisible();
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/$/);
});

test("the map gets the login back after the server was unreachable at load (server mocked)", async ({
  page,
}) => {
  // As while the API server restarts: the proxy answers 500 with no body.
  let down = true;
  await page.route("**/api/v1/sessions/current", (route) =>
    down
      ? route.fulfill({ status: 500, body: "" })
      : route.fulfill({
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
    route.fulfill({ json: { systemId: 30000142 } }),
  );
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) => route.abort());

  const failed = page.waitForResponse("**/api/v1/sessions/current");
  await page.goto("/");
  await failed;
  await expect(page.getByRole("status")).toContainText("Could not check your session.");
  await expect(page.getByRole("img", { name: "Universe map" })).toHaveCount(0);

  down = false;

  // The next try is a few seconds away at most.
  await expect(page.getByRole("banner")).toContainText("Some Pilot", { timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Follow my location" })).toBeVisible();
});

test("opening #/settings while logged out shows the login screen", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/#/settings");
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save settings" })).toHaveCount(0);
});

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

test("the separator between the map and the panel resizes them by dragging and by keys", async ({
  page,
}) => {
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  const panel = page.getByRole("complementary", { name: "Information" });
  const separator = page.getByRole("separator", { name: "Resize the information panel" });
  await expect(separator).toHaveAttribute("aria-orientation", "vertical");
  await expect(separator).toHaveAttribute("aria-valuenow", /\d/);
  await expect(separator).toHaveAttribute("aria-valuemin", /\d/);
  await expect(separator).toHaveAttribute("aria-valuemax", /\d/);
  // The pane's width: the panel inside it, plus its 8px inset from the window's edge.
  const width = async () => Math.round((await panel.boundingBox())?.width ?? 0) + 8;
  const mapWidth = async () => Math.round((await map.boundingBox())?.width ?? 0);
  expect(await width()).toBe(420);

  // Drag 200 px to the left: the panel grows by that much, and the map gives it up.
  const atFirst = await onScreen(map);
  const mapBefore = await mapWidth();
  const box = await separator.boundingBox();
  if (box === null) throw new Error("the separator is not drawn");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 200, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(width).toBeGreaterThan(610);
  expect(await width()).toBeLessThan(630);
  expect(await mapWidth()).toBeLessThan(mapBefore - 190);
  // The map is cropped around its middle, not drawn smaller.
  await expectSameScale(map, atFirst);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("split-view-wide-panel.png", { fullPage: true });

  // The width is remembered over a reload.
  const dragged = await width();
  await page.reload();
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await expect.poll(width).toBe(dragged);

  // Keys: the arrows move the separator, Home and End go to the limits.
  await separator.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(width).toBeLessThan(dragged);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(width).toBe(dragged);
  await page.keyboard.press("End"); // the separator to the far right: the panel's smallest width
  await expect.poll(width).toBe(300);
  await page.keyboard.press("Home"); // to the far left: the map's smallest width
  await expect.poll(mapWidth).toBe(420);

  // A smaller window keeps the scale too.
  const beforeWindow = await onScreen(map);
  await page.setViewportSize({ width: 900, height: 600 });
  await expectSameScale(map, beforeWindow);

  // A smaller window takes the room from the panel, never below the map's smallest width.
  await page.setViewportSize({ width: 900, height: 720 });
  await expect.poll(mapWidth).toBeGreaterThanOrEqual(420);
  await expect.poll(width).toBeGreaterThanOrEqual(300);
  expect((await width()) + (await mapWidth())).toBeLessThan(900);

  // Below 800 px the panel goes under the map.
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(separator).toHaveAttribute("aria-orientation", "horizontal");
  const mapBox = await map.boundingBox();
  const panelBox = await panel.boundingBox();
  if (mapBox === null || panelBox === null) throw new Error("a pane is not drawn");
  expect(panelBox.y).toBeGreaterThan(mapBox.y + mapBox.height - 1);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("split-view-narrow.png", { fullPage: true });
});

test("the universe map marks the player, follows and selects it until dragged away (server mocked)", async ({
  page,
}) => {
  test.slow(); // waits for a few polls of the location, 7 s apart
  let location: object = { systemId: 30000142 }; // Jita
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
  await page.route("**/api/v1/characters/*/location", (route) => route.fulfill({ json: location }));
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  const nextPoll = { timeout: 15_000 };

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  const layer = map.locator("g").first();
  const marker = page.getByTestId("pilot-marker");
  const selected = page.getByRole("region", { name: "Selected system" });
  const follow = page.getByRole("button", { name: "Follow my location" });

  // Following by default: the map goes to Jita at 24x.
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(page.getByText("Some Pilot is in Jita.")).toBeAttached();
  await expect(map.getByText("Jita", { exact: true })).toBeVisible();
  // Following selects the character's system too, without opening the dock by itself.
  await expect(selected).toHaveCount(0);
  // The portrait, from CCP's image server (mocked above), with the name beside it.
  await expect(marker.locator("image")).toHaveAttribute(
    "href",
    "https://images.evetech.net/characters/91000001/portrait?size=64",
  );
  await expect(marker.getByText("Some Pilot", { exact: true })).toBeVisible();
  // The portrait stands above Jita's dot, which is at the top middle of the name below it.
  const portrait = await marker.locator("image").boundingBox();
  const name = await map.getByText("Jita", { exact: true }).boundingBox();
  if (portrait === null || name === null) throw new Error("the portrait or name is not drawn");
  expect(Math.abs(portrait.x + portrait.width / 2 - (name.x + name.width / 2))).toBeLessThan(3);
  expect(name.y - (portrait.y + portrait.height)).toBeGreaterThan(6);
  expect(name.y - (portrait.y + portrait.height)).toBeLessThan(18);
  await expect(page).toHaveScreenshot("player-location.png", { fullPage: true });

  // The portrait keeps its size at any zoom.
  const size = async () => (await marker.locator("image").boundingBox())?.height ?? 0;
  const near = await size();
  expect(near).toBeCloseTo(20, 0);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(36\)$/);
  expect(await size()).toBeCloseTo(near, 0);

  // The character jumps: the map follows, at the zoom the user chose.
  const atTheStart = await layer.getAttribute("transform");
  location = { systemId: 30000144 }; // Perimeter
  await expect(page.getByText("Some Pilot is in Perimeter.")).toBeAttached(nextPoll);
  await expect(layer).not.toHaveAttribute("transform", atTheStart ?? "");
  await expect(layer).toHaveAttribute("transform", /scale\(36\)$/);
  // Picked by the search, the character's system opens the dock.
  await (await openSearch(page)).fill("Perimeter");
  await page.getByRole("button", { name: /^Perimeter/ }).click();
  await expect(selected).toContainText("0 jumps from you");
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(400); // the 200 ms glide has ended, so the drag starts from there

  // A drag stops following, and the next jump leaves the map where it is.
  const box = await map.boundingBox();
  if (box === null) throw new Error("the map is not drawn");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 5 });
  await page.waitForTimeout(150); // held still, so the map does not coast
  await page.mouse.up();
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  const dragged = await layer.getAttribute("transform");
  location = { systemId: 30000142 };
  await expect(page.getByText("Some Pilot is in Jita.")).toBeAttached(nextPoll);
  await expect(layer).toHaveAttribute("transform", dragged ?? "");
  // Not following: the selection stays too.
  await expect(selected).toContainText("Perimeter");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("player-location-not-following.png", { fullPage: true });

  // The choice is remembered, and so is where the map was left (#142).
  await page.reload();
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  await expect(layer).toHaveAttribute("transform", dragged ?? "");

  // As a first visit: from far out, switching it on again goes to the character.
  await page.evaluate(() => {
    localStorage.removeItem("yomawari.map-view");
  });
  await page.reload();
  await expect(layer).toHaveAttribute("transform", /scale\(2\.25\)$/);
  await expect(selected).toHaveCount(0);
  await expect(marker).toBeVisible();
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("player-location-far-out.png", { fullPage: true });
  await follow.click();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(selected).toContainText("Jita");

  // J-space is not on the map: a note instead of the marker, and the dock still shows the system.
  location = { systemId: 31000005 }; // Thera
  await expect(page.getByText("You are in Thera, which is not on the universe map.")).toBeVisible(
    nextPoll,
  );
  await expect(marker).toHaveCount(0);
  await expect(selected).toContainText("Thera");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("player-location-off-map.png", { fullPage: true });
});

test("the universe map asks to log in again when the location scope is missing (server mocked)", async ({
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
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({
      status: 403,
      json: {
        error: { code: "forbidden", message: "Location scope is missing", reason: "scopeMissing" },
      },
    }),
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

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Log in again" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  await expect(page.getByRole("button", { name: "Follow my location" })).toHaveCount(0);
  await expect(page).toHaveScreenshot("player-location-scope-missing.png", { fullPage: true });
});

test("the dock below the map sums up the selected system and lists its kills (server mocked)", async ({
  page,
}) => {
  const observedAt = "2026-12-12T12:00:00.000Z";
  await page.route("**/api/v1/system-activities", (route) =>
    route.fulfill({
      json: {
        systems: [
          {
            systemId: 30000142,
            shipJumps: 2481,
            shipKills: 12,
            podKills: 5,
            npcKills: 134,
            recentKills: 0,
          },
        ],
        observedAt,
      },
    }),
  );
  const kill = (
    killmailId: number,
    minutesAgo: number,
    victimShipName: string,
    victimName: string | null,
    victimAllianceName: string | null,
    attackerCount: number,
    totalValue: number,
  ) => ({
    killmailId,
    victimStanding: ["friendly", "terrible", "bad", "neutral"][killmailId % 4],
    occurredAt: new Date(Date.parse(observedAt) - minutesAgo * 60_000).toISOString(),
    victimShipTypeId: 648,
    victimShipName,
    victimCharacterId: victimName === null ? null : killmailId,
    victimName,
    victimCorporationId: 98000001,
    victimCorporationName: "Example Corporation",
    victimAllianceId: victimAllianceName === null ? null : 99000001,
    victimAllianceName,
    victimTicker: victimAllianceName === null ? "EXCO" : "EXAL",
    attackerShipTypeId: 587,
    attackerShipName: "Rifter",
    attackerCount,
    totalValue,
    pod: null,
  });
  await page.route("**/api/v1/sovereignties", (route) =>
    route.fulfill({
      json: { systems: [{ systemId: 30000142, relation: "neutral" }], personalized: true },
    }),
  );
  await page.route("**/api/diplomacy/sovereignty/holder?*", (route) =>
    route.fulfill({
      json: { holder: { allianceId: 99000001, name: "Example Alliance", ticker: "EXAL" } },
    }),
  );
  // Plain squares for CCP's pictures: ships one colour, faces another.
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${route.request().url().includes("/characters/") ? "#c08a5f" : "#5fa8d3"}"/></svg>`,
    }),
  );
  let failing = false;
  await page.route("**/api/activity/kills?*", (route) =>
    failing
      ? route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "down" } } })
      : route.fulfill({
          json: {
            systemId: 30000142,
            kills: [
              kill(140000004, 7, "Capsule", "Pilot Beta", null, 1, 10_000),
              {
                ...kill(140000003, 9, "Tayra", "Pilot Alpha", null, 14, 1_840_000_000),
                pod: {
                  killmailId: 140000005,
                  occurredAt: new Date(Date.parse(observedAt) - 8 * 60_000).toISOString(),
                  totalValue: 12_000_000,
                },
              },
              kill(140000002, 190, "Mobile Tractor Unit", null, "Example Alliance", 2, 12_500_000),
              kill(
                140000001,
                3000,
                "Federation Navy Comet",
                "A Pilot With A Rather Long Name",
                "An Alliance With An Even Longer Name",
                3,
                96_300_000,
              ),
            ],
            missing: null,
            personalized: true,
            observedAt,
          },
        }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);

  const selected = page.getByRole("region", { name: "Selected system" });
  await expect(selected).toContainText("The Forge");
  await expect(selected).toContainText("Sovereignty: neutral · Example Alliance [EXAL]");
  await expect(selected).toContainText("2,481");
  await expect(selected.getByRole("link", { name: /^Jita on Dotlan/ })).toHaveAttribute(
    "href",
    "https://evemaps.dotlan.net/system/Jita",
  );
  // One line per kill, as high as its pictures.
  const rows = selected.getByRole("listitem");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText("1.8B");
  await expect(rows.nth(1)).toContainText("8m");
  const oneLine = async () => {
    for (const row of await rows.all()) expect((await row.boundingBox())?.height).toBeLessThan(40);
  };
  await oneLine();
  await expect(selected.getByRole("link", { name: /^Killmails of Tayra/ })).toHaveAttribute(
    "href",
    "https://zkillboard.com/ship/648/",
  );
  // The dock is under the map, beside the panel, and leaves the map most of the height.
  const height = async () => Math.round((await map.boundingBox())?.height ?? 0);
  const mapBox = await map.boundingBox();
  const dockBox = await selected.boundingBox();
  if (mapBox === null || dockBox === null) throw new Error("the map or the dock is not drawn");
  expect(dockBox.y).toBeGreaterThan(mapBox.y + mapBox.height);
  expect(dockBox.y + dockBox.height).toBe(720);
  expect(mapBox.height).toBeGreaterThan(380);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("system-dock.png", { fullPage: true });

  // The separator between the map and the dock moves by dragging and by keys, and the height is
  // remembered over a reload.
  const dockSeparator = page.getByRole("separator", { name: "Resize the system dock" });
  await expect(dockSeparator).toHaveAttribute("aria-orientation", "horizontal");
  const full = await height();
  const docked = await onScreen(map);
  const handle = await dockSeparator.boundingBox();
  if (handle === null) throw new Error("the separator is not drawn");
  const gripX = handle.x + handle.width / 2;
  const gripY = handle.y + handle.height / 2;
  await page.mouse.move(gripX, gripY);
  await page.mouse.down();
  await page.mouse.move(gripX, gripY - 100, { steps: 6 });
  await page.mouse.up();
  await expect.poll(height).toBeLessThan(full - 90);
  await expectSameScale(map, docked);
  const shrunk = await height();
  await dockSeparator.focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(height).toBeGreaterThan(shrunk);
  await page.keyboard.press("End"); // the separator to the bottom: the smallest dock
  await expect.poll(async () => Math.round((await selected.boundingBox())?.height ?? 0)).toBe(120);
  // The kills scroll under the summary, which stays in sight.
  await rows.last().scrollIntoViewIfNeeded();
  await expect(selected.getByRole("heading", { name: /Jita/ })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home"); // to the top: the smallest map
  await expect.poll(height).toBe(240);
  await page.keyboard.press("ArrowDown");
  const kept = await height();
  await page.reload();
  await expect(map).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  // The search glides there: the map is measured below, so wait until it has arrived.
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect.poll(height).toBe(kept);
  await dockSeparator.dblclick(); // back to the height it started with
  await expect.poll(height).toBe(full);

  // Closed, the map has the whole height again, and keeps its zoom and scale.
  const beforeClose = await onScreen(map);
  await selected.getByRole("button", { name: "Close the system dock" }).click();
  await expect(selected).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect.poll(height).toBe(720 - 57);
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expectSameScale(map, beforeClose);

  // At the narrowest map beside the panel, nothing sticks out sideways.
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await page.getByRole("separator", { name: "Resize the information panel" }).focus();
  await page.keyboard.press("Home");
  await expect.poll(async () => (await selected.boundingBox())?.width).toBeLessThanOrEqual(420);
  const fits = () =>
    selected.evaluate((section) =>
      [section, ...section.querySelectorAll("div")].every(
        (box) => box.scrollWidth <= box.clientWidth,
      ),
    );
  expect(await fits()).toBe(true);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("system-dock-min-width.png", { fullPage: true });

  // In a narrow window the dock is still under the map, above the panel.
  await page.setViewportSize({ width: 600, height: 900 });
  await page.reload();
  await expect(map).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(dockSeparator).toHaveAttribute("aria-orientation", "horizontal");
  expect(await fits()).toBe(true);
  expect(await height()).toBeGreaterThanOrEqual(240);
  const dockBelow = await selected.boundingBox();
  const panelBelow = await page.getByRole("complementary").boundingBox();
  if (dockBelow === null || panelBelow === null) throw new Error("a pane is not drawn");
  expect(panelBelow.y).toBeGreaterThan(dockBelow.y + dockBelow.height);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("system-dock-narrow.png", { fullPage: true });

  // At a phone's width the pilot's name and the pod's value go, so that the ship's can be read. The
  // ticker stays.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(selected.getByText("Pilot Alpha", { exact: true })).toBeHidden();
  const ticker = rows.nth(1).getByText("[EXCO]");
  await expect(ticker).toBeVisible();
  expect(await ticker.evaluate((tag) => tag.scrollWidth <= tag.clientWidth)).toBe(true);
  await expect(selected.getByRole("link", { name: /^Killmails of Pilot Alpha/ })).toBeVisible();
  await oneLine();
  expect(await fits()).toBe(true);
  await expect(page).toHaveScreenshot("system-dock-phone.png", { fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });

  // Another system, whose kills cannot be read.
  failing = true;
  await (await openSearch(page)).fill("Perimeter");
  await page.getByRole("button", { name: /^Perimeter/ }).click();
  await expect(selected.getByRole("alert")).toHaveText("Could not load kills.");
  await expect(selected.getByRole("listitem")).toHaveCount(0);
});

// A lower map cuts the top and bottom off rather than drawing smaller, so it pans to keep the
// selected system in sight.
for (const edge of ["top", "bottom"] as const) {
  test(`a system clicked near the ${edge} of a tall map stays in sight when the dock opens (server mocked)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 960, height: 1040 });
    await page.goto("/");
    const map = page.getByRole("img", { name: "Universe map" });
    await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
    await (await openSearch(page)).fill("Jita");
    await page.getByRole("button", { name: /^Jita/ }).click();
    const layer = map.locator("g").first();
    await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
    await page.getByRole("button", { name: "Close the system dock" }).click();
    const whole = await map.boundingBox();
    if (whole === null) throw new Error("the map is not drawn");

    // Drag Jita (in the middle) to near the edge, and click it there.
    const x = whole.x + whole.width / 2;
    const y = whole.y + whole.height / 2;
    const at = edge === "top" ? whole.y + 60 : whole.y + whole.height - 60;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, at, { steps: 10 });
    await page.waitForTimeout(150); // held still, so the map does not coast
    await page.mouse.up();
    const ring = map.getByTestId("selected-ring").locator("circle");
    const dragged = await ring.boundingBox();
    if (dragged === null) throw new Error("Jita has no ring");
    await page.mouse.click(dragged.x + dragged.width / 2, dragged.y + dragged.height / 2);

    const dock = page.getByRole("region", { name: "Selected system" });
    await expect(dock).toContainText("Jita");
    const inside = async () => {
      const frame = await map.boundingBox();
      const box = await ring.boundingBox();
      if (frame === null || box === null) return false;
      return (
        box.x >= frame.x &&
        box.x + box.width <= frame.x + frame.width &&
        box.y >= frame.y &&
        box.y + box.height <= frame.y + frame.height
      );
    };
    await expect.poll(inside).toBe(true);

    // And when the dock is made as tall as it goes.
    await page.getByRole("separator", { name: "Resize the system dock" }).focus();
    await page.keyboard.press("Home");
    await expect.poll(async () => (await map.boundingBox())?.height).toBe(240);
    await expect.poll(inside).toBe(true);
  });
}

test("the dock says when the kill list may be incomplete (server mocked)", async ({ page }) => {
  await page.route("**/api/activity/kills?*", (route) =>
    route.fulfill({
      json: {
        systemId: 30000142,
        kills: [],
        missing: "recent",
        personalized: true,
        observedAt: "2026-12-12T12:00:00.000Z",
      },
    }),
  );
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();

  const selected = page.getByRole("region", { name: "Selected system" });
  await expect(selected.getByRole("status")).toContainText("newest kills may be missing");
  await expect(selected).toContainText("No recent kills.");
  await expect(selected).toHaveScreenshot("system-dock-missing.png");
});

// A recent-kills answer for the map's reports.
const observedAt = "2026-12-12T12:00:00.000Z";
const ago = (seconds: number) => new Date(Date.parse(observedAt) - seconds * 1000).toISOString();
// Ship groups: Frigate, Cruiser, Battleship.
const shipNames = new Map([
  [25, "Rifter"],
  [26, "Rupture"],
  [27, "Tempest"],
]);
const shipTypes = new Map([
  [25, 587],
  [26, 629],
  [27, 639],
]);
const side = (first: number, groups: number[], seconds: number) => ({
  playerCount: groups.length,
  friendlyCount: 0,
  ships: [...new Set(groups)].map((shipGroupId) => ({
    shipGroupId,
    shipTypeId: shipTypes.get(shipGroupId) ?? null,
    shipName: shipNames.get(shipGroupId) ?? null,
    count: groups.filter((other) => other === shipGroupId).length,
    friendlyCount: 0,
  })),
  pilots: groups.map((shipGroupId, i) => ({
    characterId: first + i,
    name: `Pilot ${String(first + i)}`,
    corporationId: 98000001,
    corporationName: "Some Corporation",
    allianceId: i === 1 ? null : 99000001,
    allianceName: i === 1 ? null : "Some Alliance",
    ticker: i === 1 ? "SOMEC" : "SOMEA",
    shipTypeId: shipTypes.get(shipGroupId) ?? null,
    shipGroupId,
    shipName: shipNames.get(shipGroupId) ?? null,
    killmailId: first + i,
    lastSeenAt: ago(seconds),
    friendly: false,
  })),
});
const report = (
  systemId: number,
  attackers: ReturnType<typeof side>,
  losses: ReturnType<typeof side>,
) => ({
  killmailId: systemId,
  systemId,
  occurredAt: ago(150),
  victimCharacterId: null,
  victimName: null,
  victimCorporationName: null,
  victimAllianceId: null,
  victimAllianceName: null,
  victimShipTypeId: null,
  victimShipGroupId: null,
  victimShipName: null,
  killCount: 1,
  newestKillAt: ago(150),
  attackers,
  losses: { ...losses, latestAt: null },
});
const nobody = side(1, [], 0);

/**
 * The kills behind reports: each listed loss, by the report's attackers. A report without losses
 * gets one victim, a friend: friends are not in the reports, but their losses are in the feed.
 */
const recordsOf = (kills: readonly ReturnType<typeof report>[]) =>
  kills.flatMap(({ systemId, attackers, losses }) => {
    const friend = {
      ...side(900, [25], 0).pilots[0],
      characterId: systemId,
      name: "Some Friend",
      lastSeenAt: attackers.pilots[0]?.lastSeenAt,
    };
    const victims = losses.pilots.length > 0 ? losses.pilots : [friend];
    return victims.map((victim, i) => ({
      killmailId: systemId * 100 + i,
      systemId,
      occurredAt: attackers.pilots[0]?.lastSeenAt ?? victim.lastSeenAt,
      // The first pilot to lose a ship lost the pod too.
      pod:
        losses.pilots.length > 0 && i === 0
          ? { killmailId: systemId * 100 + 99, occurredAt: ago(60), totalValue: 35_000_000 }
          : null,
      victim: {
        ...victim,
        standing: losses.pilots.length === 0 ? "friendly" : (["terrible", "bad"][i] ?? "neutral"),
      },
      attackers: {
        playerCount: attackers.playerCount,
        friendlyCount: 0,
        ships: attackers.ships,
        pilots: attackers.pilots.slice(0, 5),
      },
    }));
  });
const answer = (kills: readonly ReturnType<typeof report>[]) => ({
  since: ago(30 * 60),
  truncated: false,
  personalized: true,
  observedAt,
  kills,
  records: recordsOf(kills),
  recordsTruncated: false,
});
test("the universe map marks enemies seen and enemy losses (server mocked)", async ({ page }) => {
  // The ages count up: they are held still, at the time of the answers.
  await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
  // Portraits and logos come from CCP's image server: plain squares stand in for them.
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  await page.route("**/api/activity/recent-kills?*", (route) =>
    route.fulfill({
      json: answer([
        // Jita: three new enemies and a loss.
        report(30000142, side(10, [25, 26, 27], 90), side(20, [25], 150)),
        // Perimeter: eight a while ago, shown as a number.
        report(30000144, side(30, [25, 25, 25, 26, 26, 26, 27, 27], 6 * 60 + 30), nobody),
        // New Caldari: a stale one, standing still.
        report(30000145, side(50, [26], 8 * 60 + 40), nobody),
        // Maurasi: only a loss.
        report(30000140, nobody, side(60, [27], 4 * 60 + 30)),
      ]),
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  // Far out: dots only.
  await expect(map.locator("[data-system]")).toHaveCount(4);
  await expect(map.getByText("3 pilots \u00b7 1:30")).toHaveCount(0);
  await expect(page).toHaveScreenshot("universe-map-reports-far.png", { fullPage: true });

  await (await openSearch(page)).fill("Jita");
  await page.getByRole("list", { name: "Matching systems" }).getByRole("button").first().click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(map.getByText("3 pilots \u00b7 1:30")).toBeVisible();
  await expect(map.getByText("8 pilots \u00b7 6:30")).toBeVisible();
  await expect(page).toHaveScreenshot("universe-map-reports.png", { fullPage: true });

  // A mouse resting on Jita's dot shows its card.
  const jita = await map.locator('[data-system="30000142"] circle[class*=ring]').boundingBox();
  if (jita === null) throw new Error("Jita has no ring");
  await page.mouse.move(jita.x + jita.width / 2, jita.y + jita.height / 2);
  const card = page.getByRole("tooltip");
  await expect(card).toContainText("Jita");
  await expect(card).not.toContainText("zKillboard");
  await expect
    .poll(() =>
      card
        .locator("img")
        .evaluateAll((imgs) => imgs.every((img) => (img as HTMLImageElement).complete)),
    )
    .toBe(true);
  await expect(page).toHaveScreenshot("universe-map-report-card.png", { fullPage: true });

  // It goes when the map is pressed.
  await page.mouse.down();
  await expect(card).toHaveCount(0);
  await page.mouse.up();
});

test("the player's portrait leaves the report on its own system in sight (server mocked)", async ({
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
    route.fulfill({ json: { systemId: 30000142 } }),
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
  // Six new enemies in Jita, shown as a number at the top of the ring.
  await page.route("**/api/activity/recent-kills?*", (route) =>
    route.fulfill({
      json: answer([report(30000142, side(10, [25, 25, 26, 26, 27, 27], 90), nobody)]),
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  const label = map.getByText("6 pilots \u00b7 1:30");
  await expect(label).toBeVisible();
  const marker = page.getByTestId("pilot-marker");
  await expect(marker.locator("image")).toBeVisible();

  const portrait = await marker.locator("image").boundingBox();
  const badge = await map.locator("[data-system] circle").nth(1).boundingBox();
  const text = await label.boundingBox();
  if (portrait === null || badge === null || text === null) throw new Error("not drawn");
  expect(portrait.y + portrait.height).toBeLessThanOrEqual(badge.y);
  expect(portrait.y + portrait.height).toBeLessThanOrEqual(text.y);
  await expect(page).toHaveScreenshot("universe-map-report-here.png", { fullPage: true });
});

test("the dock says when a refresh of the kills fails (server mocked)", async ({ page }) => {
  await page.clock.install();
  let failing = false;
  await page.route("**/api/activity/kills?*", (route) =>
    failing
      ? route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "down" } } })
      : route.fulfill({
          json: {
            systemId: 30000142,
            kills: [],
            missing: null,
            personalized: true,
            observedAt: "2026-12-12T12:00:00.000Z",
          },
        }),
  );
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  const selected = page.getByRole("region", { name: "Selected system" });
  await expect(selected).toContainText("No recent kills.");

  failing = true;
  await page.clock.runFor(70_000);
  await expect(selected.getByRole("alert")).toHaveText("Could not refresh, showing older data.");
  await expect(selected).toHaveScreenshot("system-dock-stale.png");
});

test("a full report card stays inside the map near mid-height (server mocked)", async ({
  page,
}) => {
  // The ages count up: they are held still, at the time of the answers.
  await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  // Ten enemies and ten losses, each with a line of its own.
  const ten = [25, 25, 25, 25, 26, 26, 26, 27, 27, 27];
  await page.route("**/api/activity/recent-kills?*", (route) =>
    route.fulfill({
      json: answer([report(30000142, side(100, ten, 90), side(200, ten, 150))]),
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("list", { name: "Matching systems" }).getByRole("button").first().click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  // The dock leaves the map too low for so full a card: close it.
  await page.getByRole("button", { name: "Close the system dock" }).click();
  const dot = await map
    .locator('[data-system="30000142"] circle[class*=ring]')
    .first()
    .boundingBox();
  if (dot === null) throw new Error("Jita has no ring");
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);

  const card = page.getByRole("tooltip");
  await expect(card).toContainText("+8 more kills");
  const frame = await map.boundingBox();
  const box = await card.boundingBox();
  if (frame === null || box === null) throw new Error("not drawn");
  expect(box.x).toBeGreaterThanOrEqual(frame.x);
  expect(box.y).toBeGreaterThanOrEqual(frame.y);
  expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
  expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
  // All of it: nothing is cut off by the card's own limit.
  expect(await card.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
});

test.describe("with the clock in UTC", () => {
  test.use({ timezoneId: "UTC" });

  test("the feed says until when the server is blocked from the live feed (server mocked)", async ({
    page,
  }) => {
    // The ages count up: they are held still, at the time of the answers.
    await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
    await page.route("**/api/activity/recent-kills?*", (route) =>
      route.fulfill({
        status: 503,
        json: {
          error: { code: "unavailable", message: "blocked", retryAt: "2026-12-12T13:05:00.000Z" },
        },
      }),
    );

    await page.goto("/");
    const feed = page.getByRole("region", { name: "Recent reports" });
    await expect(feed.getByRole("alert")).toHaveText(
      "The live killmail feed is blocked until 13:05. No new reports before then.",
    );
    await expect(feed).toHaveScreenshot("report-feed-blocked.png");

    // Also when the feed has its own window.
    const opened = page.context().waitForEvent("page");
    await feed.getByRole("button", { name: "Open the feed in its own window" }).click();
    const own = (await opened).getByRole("region", { name: "Recent reports" });
    await expect(own.getByRole("alert")).toHaveText(/feed is blocked until 13:05/);
  });
});

test("the feed lists the reports, filters them and takes the map to a clicked one (server mocked)", async ({
  page,
}) => {
  await page.clock.install();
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
  // In Jita, with following off so that the map stays where the test puts it.
  await page.addInitScript(() => {
    localStorage.setItem("yomawari.follow-player", "off");
  });
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({ json: { systemId: 30000142 } }),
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
  const jita = report(30000142, side(10, [25, 26], 90), side(20, [27, 25], 150));
  const fleet = report(30000145, side(30, Array<number>(12).fill(26), 6 * 60), nobody);
  let kills = [jita, fleet];
  // Friends alone caught one in New Caldari.
  const friends = side(40, [25, 25, 26], 6 * 60);
  const caught = {
    killmailId: 1,
    systemId: 30000145,
    occurredAt: ago(7 * 60),
    pod: null,
    victim: { ...side(70, [27], 0).pilots[0], standing: "terrible" },
    attackers: {
      playerCount: 3,
      friendlyCount: 3,
      ships: friends.ships,
      pilots: friends.pilots.map((p) => ({ ...p, ticker: "FRND", friendly: true })),
    },
  };
  await page.route("**/api/activity/recent-kills?*", (route) =>
    route.fulfill({
      json: { ...answer(kills), records: [...recordsOf(kills), caught] },
    }),
  );

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  const feed = page.getByRole("region", { name: "Recent reports" });
  const rows = feed.getByRole("button", { name: /^Show / });
  await expect(rows).toHaveText(["Jita", "New Caldari"]);
  await expect(feed).toContainText("0 jumps · 1:00");
  // Many who did it: two are named, the rest summed up by ship.
  await expect(feed).toContainText("+10 more: Rupture ×10");
  // A friend's loss is told too, as a loss rather than a kill.
  await expect(feed.locator('[data-standing="friendly"]')).toHaveText("Loss");
  await expect(feed.getByRole("combobox", { name: "Sort" })).toHaveValue("nearest");
  await expect(feed.getByRole("combobox", { name: "Distance" })).toHaveValue("10");

  // A system that was not in the answer before lights up.
  kills = [report(30000140, nobody, side(60, [27], 30)), jita, fleet];
  await page.clock.runFor(11_000);
  await expect(rows).toHaveText(["Jita", "Maurasi", "New Caldari"]);
  await expect(feed.locator("li[data-fresh]")).toHaveCount(1);
  await expect
    .poll(() =>
      feed
        .locator("img")
        .evaluateAll((imgs) => imgs.every((img) => (img as HTMLImageElement).complete)),
    )
    .toBe(true);
  await expect(page).toHaveScreenshot("report-feed.png", { fullPage: true });

  // The line of friends opens to their rows by keyboard, without taking the map along.
  const line = feed.getByRole("button", { name: /3 friends/ });
  await expect(line).toContainText("[FRND]");
  const card = feed.locator("li", { has: page.getByRole("button", { name: "Show New Caldari" }) });
  await line.scrollIntoViewIfNeeded();
  await expect(card).toHaveScreenshot("report-feed-friends.png");
  await line.focus();
  const view = await map.locator("g").first().getAttribute("transform");
  await page.keyboard.press("Enter");
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await expect(feed).toContainText("Pilot 42");
  await expect(map.locator("g").first()).toHaveAttribute("transform", view ?? "");
  await page.keyboard.press("Space");
  await expect(feed).not.toContainText("Pilot 42");

  await feed.getByRole("combobox", { name: "Source" }).selectOption("intel");
  await expect(feed).toContainText("No reports match the filters.");
  await feed.getByRole("combobox", { name: "Source" }).selectOption("all");
  await feed.getByRole("combobox", { name: "Sort" }).selectOption("newest");
  await expect(rows.first()).toHaveText("Maurasi");

  // The choices are there again on the next visit.
  await page.reload();
  await expect(feed.getByRole("combobox", { name: "Sort" })).toHaveValue("newest");
  await expect(rows.first()).toHaveText("Maurasi");

  // A click anywhere on a row takes the map there, and the feed stays.
  await feed.getByText("0 jumps · 1:00").click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(feed).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected system" })).toContainText("Jita");
  // The filters are as they were left.
  await expect(feed.getByRole("combobox", { name: "Sort" })).toHaveValue("newest");

  // At the narrowest panel nothing sticks out sideways.
  await page.getByRole("separator", { name: "Resize the information panel" }).focus();
  await page.keyboard.press("End");
  await expect
    .poll(async () => (await page.getByRole("complementary").boundingBox())?.width)
    .toBeLessThanOrEqual(300);
  expect(
    await feed.evaluate((el) => (el.parentElement?.scrollWidth ?? 0) - el.clientWidth),
  ).toBeLessThanOrEqual(0);
  await page.mouse.move(0, 0);
  // A new row is lit up until the next answer: have one come, however slow the steps above were.
  await page.clock.runFor(11_000);
  await expect(feed.locator("li[data-fresh]")).toHaveCount(0);
  await expect(page).toHaveScreenshot("report-feed-min-width.png", { fullPage: true });
});

// The feed's own window (ADR 0016). Playwright never delivers what a new window loads while any
// route is set, so its pictures stay empty here (they load in a browser) and are masked.
for (const kind of ["Picture-in-Picture", "popup"] as const) {
  test(`the feed moves to its own window and back: ${kind} (server mocked)`, async ({ page }) => {
    // The ages count up: they are held still, at the time of the answers.
    await page.clock.setFixedTime("2026-12-12T12:00:00.000Z");
    test.slow(); // It waits for real polls in the new window.
    if (kind === "popup") {
      // As in a browser without Document Picture-in-Picture.
      await page.addInitScript(() => {
        Object.defineProperty(window, "documentPictureInPicture", { value: undefined });
      });
    }
    let kills: ReturnType<typeof report>[] = [];
    await page.route("**/api/activity/recent-kills?*", (route) =>
      route.fulfill({
        json: answer(kills),
      }),
    );
    await page.route("https://images.evetech.net/**", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
      }),
    );
    await page.goto("/");
    const map = page.getByRole("img", { name: "Universe map" });
    await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
    const here = page.getByRole("region", { name: "Recent reports" });
    await expect(here).toContainText("No reports in the last 10 minutes.");

    const opened = page.context().waitForEvent("page");
    await here.getByRole("button", { name: "Open the feed in its own window" }).click();
    const own = await opened;
    const feed = own.getByRole("region", { name: "Recent reports" });
    await expect(feed).toContainText("No reports in the last 10 minutes.");
    await expect(here).toBeHidden();
    await expect(page.getByText("The feed is in its own window.")).toBeVisible();
    await expect(own).toHaveTitle("Reports – yomawari");
    // The theme is there, and no quirks mode.
    await expect(own.locator("html")).toHaveCSS("background-color", "rgb(15, 20, 25)");
    expect(await own.evaluate(() => document.compatMode)).toBe("CSS1Compat");

    // The tab goes behind the game: the open window still gets news.
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    kills = [report(30000142, side(10, [25], 90), nobody)];
    await expect(feed).toContainText("Jita", { timeout: 20_000 });
    kills = [report(30000145, side(30, [26], 30), nobody), ...kills];
    await expect(feed).toContainText("New Caldari", { timeout: 20_000 });
    if (kind === "Picture-in-Picture") {
      await own.setViewportSize({ width: 360, height: 640 });
      await expect(feed.locator("li[data-fresh]")).toHaveCount(0, { timeout: 20_000 });
      await expect(own).toHaveScreenshot("report-feed-window.png", { mask: [own.locator("img")] });
    }

    // A row takes the main map there.
    await feed.getByRole("button", { name: "Show Jita on the map" }).click();
    await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);

    await own.close();
    await expect(here).toContainText("New Caldari");
    await expect(page.getByText("The feed is in its own window.")).toBeHidden();
  });
}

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
  await page.route("**/api/activity/recent-kills?*", (route) =>
    route.fulfill({
      json: answer([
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

test("a new enemy report nearby raises an alert, also from a hidden tab (server mocked)", async ({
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
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({ json: { systemId: 30000142 } }),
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
  await page.route("**/api/v1/characters/*/settings", (route) =>
    route.fulfill({
      json: {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      },
    }),
  );
  // As in a browser that plays nothing before a click, and counting the notes started.
  await page.addInitScript(() => {
    const started: number[] = [];
    class SilentContext {
      state = "suspended";
      currentTime = 0;
      destination = {};
      onstatechange: (() => void) | null = null;
      resume() {
        this.state = "running";
        this.onstatechange?.();
        return Promise.resolve();
      }
      createGain() {
        return {
          gain: { setValueAtTime: () => 0, linearRampToValueAtTime: () => 0 },
          connect: () => ({}),
        };
      }
      createOscillator() {
        const frequency = { value: 0 };
        return {
          frequency,
          connect: (node: object) => node,
          start: () => started.push(frequency.value),
          stop: () => 0,
        };
      }
    }
    Object.assign(window, { AudioContext: SilentContext, started });
  });
  const played = () => page.evaluate(() => (window as unknown as { started: number[] }).started);

  // Intel as the server tells it, each line written just now.
  const lines: object[] = [];
  const say = (systemId: number, ship: string) =>
    lines.push({
      systemId,
      gateSystemId: null,
      reportedAt: new Date(Date.now()).toISOString(),
      status: "sighting",
      pilots: [],
      ships: [{ shipTypeId: 22456, shipGroupId: 541, shipName: ship, count: 2 }],
      count: null,
      notes: [],
    });
  // There before the page is opened: no news.
  say(30000144, "Sabre");
  await page.route("**/api/intel/reports?*", (route) =>
    route.fulfill({
      json: { reports: lines, personalized: true, observedAt: new Date().toISOString() },
    }),
  );
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  // Not a region's name: following zooms in on the character, where regions are not named.
  await expect(map.getByText("Some Pilot", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText("Perimeter");
  const alerts = page.getByRole("region", { name: "Enemy alerts" });
  await expect(alerts.getByRole("listitem")).toHaveCount(0);

  const enable = page.getByRole("button", { name: "Sound off — click to enable" });
  await expect(enable).toBeVisible();
  await expect(page.getByRole("banner")).toHaveScreenshot("header-sound-off.png", {
    mask: [page.getByRole("banner").locator("img")],
  });
  await enable.click();
  await expect(enable).toHaveCount(0);

  // The tab goes behind the game: what is new is still asked for, and heard.
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  say(30000145, "Loki");
  await expect(alerts.getByRole("listitem")).toContainText("New Caldari", { timeout: 25_000 });
  await expect(alerts.getByRole("listitem")).toContainText("Loki");
  await expect.poll(played).not.toHaveLength(0);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // The character's own system: the other sound, and its card on top.
  const before = (await played()).length;
  say(30000142, "Stratios");
  await expect(alerts.getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });
  await expect(alerts.getByRole("listitem").first()).toContainText("Jita");
  await expect.poll(async () => (await played()).length - before).toBe(4);
  await page.mouse.move(0, 0);
  // The masks are as wide as the ages, which count up: with digits of one width they stay put.
  await page.addStyleTag({ content: "* { font-variant-numeric: tabular-nums !important; }" });
  await expect(page).toHaveScreenshot("enemy-alerts.png", {
    // The ages count up.
    mask: [
      alerts.getByText(/^\d+:\d\d$/),
      page.getByRole("region", { name: "Recent reports" }),
      map.locator("text", { hasText: /\d:\d\d/ }),
      page.getByRole("banner").locator("img"),
    ],
  });

  // On Capsuleers too: the card stays.
  await page.getByRole("link", { name: "Capsuleers" }).click();
  await expect(alerts.getByRole("listitem")).toHaveCount(2);
  await expect(alerts.getByRole("listitem").first()).toBeVisible();

  // In the feed's window too.
  await page.getByRole("link", { name: "Intel", exact: true }).click();
  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Open the feed in its own window" }).click();
  const own = await opened;
  await expect(own.getByRole("region", { name: "Enemy alerts" })).toContainText("Jita");

  // A card goes to Intel, takes the map to its system, and goes.
  await page.getByRole("link", { name: "Capsuleers" }).click();
  await alerts.getByRole("button", { name: /Jita/ }).click();
  await expect(alerts.getByRole("listitem")).toHaveCount(1);
  await expect(page).toHaveURL(/#\/$/);
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
});

test("the alerts say that they stopped when the session ends behind the game (server mocked)", async ({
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
  let session = true;
  let asked = 0;
  await page.route("**/api/v1/characters/*/location", (route) => {
    asked += 1;
    return session
      ? route.fulfill({ json: { systemId: 30000142 } })
      : route.fulfill({
          status: 401,
          json: { error: { code: "unauthorized", message: "Login required" } },
        });
  });
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  await page.route("**/api/v1/characters/*/settings", (route) =>
    route.fulfill({
      json: {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      },
    }),
  );
  // As where the page may play at once, counting the notes started.
  await page.addInitScript(() => {
    const started: number[] = [];
    class CountingContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = () => Promise.resolve();
      createGain() {
        return {
          gain: { setValueAtTime: () => 0, linearRampToValueAtTime: () => 0 },
          connect: () => ({}),
        };
      }
      createOscillator() {
        const frequency = { value: 0 };
        return {
          frequency,
          connect: (node: object) => node,
          start: () => started.push(frequency.value),
          stop: () => 0,
        };
      }
    }
    Object.assign(window, { AudioContext: CountingContext, started });
  });
  const played = () => page.evaluate(() => (window as unknown as { started: number[] }).started);

  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("Some Pilot", { exact: true })).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  session = false;
  const stopped = page.getByRole("alert").filter({ hasText: "Enemy alerts stopped" });
  await expect(stopped).toContainText("your login has ended", { timeout: 15_000 });
  await expect(stopped.getByRole("link", { name: "Log in again" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  await expect.poll(played).toHaveLength(2);
  const askedWhenStopped = asked;

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.mouse.move(0, 0);
  await expect(stopped).toHaveScreenshot("alerts-stopped.png");
  await page.getByRole("link", { name: "Capsuleers" }).click();
  await expect(stopped).toBeVisible();
  await page.getByRole("link", { name: "About and licences" }).click();
  await expect(stopped).toBeVisible();
  await stopped.getByRole("button", { name: "Dismiss" }).click();
  await expect(stopped).toHaveCount(0);
  expect(await played()).toHaveLength(2);
  expect(asked).toBe(askedWhenStopped);
});

/**
 * A logged-in character for the system menu. The game client API is answered here, so no command
 * goes to any server, let alone to a game; `commands` collects what the page sent.
 */
async function mockGameClient(page: Page, state: { online: boolean; answer?: string }) {
  const commands: { path: string; body: unknown }[] = [];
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
  await page.route(
    /\/api\/v1\/characters\/\d+\/(online-status|waypoints|information-windows)$/,
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "GET") return route.fulfill({ json: { online: state.online } });
      commands.push({ path, body: request.postDataJSON() as unknown });
      if (state.answer === "scopeMissing") {
        return route.fulfill({
          status: 403,
          json: {
            error: {
              code: "forbidden",
              message: "Game client scope is missing",
              reason: "scopeMissing",
            },
          },
        });
      }
      return route.fulfill({ status: 202, json: { status: state.answer ?? "sent" } });
    },
  );
  await page.route("https://images.evetech.net/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
    }),
  );
  return commands;
}

/** Centres Jita with the search, and says where its ring is on the screen. */
async function findJita(page: Page) {
  const map = page.getByRole("img", { name: "Universe map" });
  await (await openSearch(page)).fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  // The dock opens on a pick and moves the middle of the map: wait for it, then close it.
  await page.getByRole("button", { name: "Close the system dock" }).click();
  await expect(map.getByText("Jita", { exact: true })).toBeVisible();
  const ring = await map.getByTestId("selected-ring").locator("circle").boundingBox();
  if (ring === null) throw new Error("no ring");
  return { map, x: ring.x + ring.width / 2, y: ring.y + ring.height / 2 };
}

test("the universe map marks the system that a right-click would act on (server mocked)", async ({
  page,
}) => {
  await mockGameClient(page, { online: true });
  await page.goto("/");
  const { map } = await findJita(page);
  const zoomOut = page.getByRole("button", { name: "Zoom out" });
  for (let i = 0; i < 2; i++) await zoomOut.click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(10\.66666/);
  const name = await map.getByText("Perimeter", { exact: true }).boundingBox();
  if (name === null) throw new Error("Perimeter is not named");
  // A few pixels off the dot, which is at the top middle of the name hanging below it.
  const x = name.x + name.width / 2 + 3;
  const y = name.y - 3;
  const marker = page.getByTestId("target-marker");

  await page.mouse.move(x, y);
  await expect(marker).toHaveText("Perimeter");
  await expect(map).toHaveCSS("cursor", "pointer");
  await expect(page.getByRole("tooltip")).toContainText("Perimeter");
  await expect(page).toHaveScreenshot("universe-map-hover.png");

  // The right-click acts on what was marked, and the mark stays with the menu, away from it.
  await page.mouse.click(x, y, { button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("Perimeter");
  await page.mouse.move(x + 100, y + 100);
  await expect(marker).toHaveText("Perimeter");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("the system menu sends a destination only by the character picked in its submenu (server mocked)", async ({
  page,
}) => {
  const commands = await mockGameClient(page, { online: true });
  await page.goto("/");
  const { x, y } = await findJita(page);

  await page.mouse.click(x, y, { button: "right" });
  const menu = page.getByRole("menu").first();
  await expect(menu).toContainText("Jita");
  await expect(menu).toContainText("The Forge");
  await expect(page.getByRole("menuitem", { name: /zKillboard/ })).toHaveAttribute(
    "href",
    "https://zkillboard.com/system/30000142/",
  );

  // Pressing the parent only opens the submenu.
  await page.getByRole("menuitem", { name: /Set destination/ }).click();
  const character = page.getByRole("menuitem", { name: /Some Pilot/ });
  await expect(character).toBeVisible();
  expect(commands).toEqual([]);
  await expect
    .poll(() => character.locator("img").evaluate((img: HTMLImageElement) => img.complete))
    .toBe(true);
  await expect(page).toHaveScreenshot("system-menu.png");

  await character.click();
  await expect(page.getByRole("status").filter({ hasText: "Some Pilot" })).toContainText(
    "destination set to Jita.",
  );
  expect(commands).toEqual([
    {
      path: "/api/v1/characters/91000001/waypoints",
      body: { systemId: 30000142, mode: "destination" },
    },
  ]);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("the system menu works by the keyboard, and says to log in again without the scope (server mocked)", async ({
  page,
}) => {
  const commands = await mockGameClient(page, { online: true, answer: "scopeMissing" });
  await page.goto("/");
  const { map } = await findJita(page);

  await map.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toContainText("Jita");
  await expect(page.getByRole("menuitem", { name: /Set destination/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitem", { name: /Some Pilot/ })).toBeFocused();
  await page.keyboard.press("Enter");

  const notice = page.getByRole("alert").filter({ hasText: "Some Pilot" });
  await expect(notice).toContainText("not allowed yet.");
  await expect(notice.getByRole("link", { name: "Log in again" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  expect(commands).toMatchObject([{ body: { mode: "waypoint" } }]);
  await expect(map).toBeFocused();
  await expect(page).toHaveScreenshot("system-menu-log-in-again.png");

  // The Menu key opens it too, and Escape closes it.
  await page.keyboard.press("ContextMenu");
  await expect(page.getByRole("menu")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(commands).toHaveLength(1);
});

test("the system menu dims a character who is not in the game, also on the dock's name (server mocked)", async ({
  page,
}) => {
  const commands = await mockGameClient(page, { online: false });
  await page.goto("/");
  const { x, y } = await findJita(page);
  // The click opens the dock again; the menu of its system is on its name too.
  await page.mouse.click(x, y);
  await page.getByRole("heading", { level: 2, name: /^Jita/ }).click({ button: "right" });

  await expect(page.getByRole("menuitem", { name: /Show info/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.getByRole("menuitem", { name: /Add waypoint/ }).click();
  const character = page.getByRole("menuitem", { name: /Some Pilot/ });
  await expect(character).toHaveAttribute("aria-disabled", "true");
  await expect(character).toContainText("offline");
  await expect(page).toHaveScreenshot("system-menu-offline.png");
  await character.click({ force: true });
  expect(commands).toEqual([]);
});

test("the system menu sends nothing by a held Enter (server mocked)", async ({ page }) => {
  const commands = await mockGameClient(page, { online: true });
  await page.goto("/");
  const { map } = await findJita(page);

  await map.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: /Set destination/ })).toBeFocused();
  // Held: a second keydown of a key that is still down is an auto-repeat.
  await page.keyboard.down("Enter");
  const character = page.getByRole("menuitem", { name: /Some Pilot/ });
  await expect(character).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await expect(character).toBeVisible();
  expect(commands).toEqual([]);

  // A press of its own sends.
  await page.keyboard.up("Enter");
  await page.keyboard.press("Enter");
  await expect.poll(() => commands).toHaveLength(1);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true });

  test("the system menu and its characters stay on the screen (server mocked)", async ({
    page,
  }) => {
    const commands = await mockGameClient(page, { online: true });
    await page.goto("/");
    const { x, y } = await findJita(page);

    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await expect(page.getByRole("menu")).toContainText("Jita");
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.getByRole("menuitem", { name: /Add waypoint/ }).tap();
    const character = page.getByRole("menuitem", { name: /Some Pilot/ });

    await expect(character).toBeInViewport({ ratio: 1 });
    for (const menu of await page.getByRole("menu").all()) {
      await expect(menu).toBeInViewport({ ratio: 1 });
    }
    await expect(page).toHaveScreenshot("system-menu-phone.png");
    await character.tap();
    await expect.poll(() => commands).toMatchObject([{ body: { mode: "waypoint" } }]);
  });
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a long press opens the system menu (server mocked)", async ({ page }) => {
    const commands = await mockGameClient(page, { online: true });
    await page.goto("/");
    const { x, y } = await findJita(page);

    // Playwright has no long press: Chromium's own touch events, held past the 700 ms.
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await expect(page.getByRole("menu")).toContainText("Jita");
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

    // Lifting the finger picks nothing: the menu stays, and nothing is sent.
    await expect(page.getByRole("menu")).toHaveCount(1);
    await page.getByRole("menuitem", { name: /Set destination/ }).tap();
    await expect(page.getByRole("menuitem", { name: /Some Pilot/ })).toBeVisible();
    expect(commands).toEqual([]);
  });
});

test('the search opens on the map by its button or "/", and closes by Esc and by a pick', async ({
  page,
}) => {
  await page.goto("/");
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  const box = page.getByLabel("Find a system");
  const button = page.getByRole("button", { name: "Search systems" });
  await expect(box).toHaveCount(0);
  await expect(page.getByRole("banner").getByRole("searchbox")).toHaveCount(0);

  await page.keyboard.press("/");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(button).toBeFocused();

  await button.click();
  await expect(box).toBeFocused();
  await box.fill("Jit");
  await expect(page.getByRole("list", { name: "Matching systems" })).toBeVisible();
  await expect(page).toHaveScreenshot("system-search.png");
  // The wheel over a long list scrolls it, and leaves the map alone.
  await box.fill("an");
  const matches = page.getByRole("list", { name: "Matching systems" });
  await expect(matches.getByRole("listitem")).toHaveCount(10);
  const layer = map.locator("g").first();
  const before = await layer.getAttribute("transform");
  await matches.hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(() => matches.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
  await expect(layer).toHaveAttribute("transform", before ?? "");

  // Panning the map closes the box, and so does a click on it.
  const area = await map.boundingBox();
  if (area === null) throw new Error("the map is not drawn");
  const x = area.x + area.width / 4;
  const y = area.y + area.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 4 });
  await page.mouse.up();
  await expect(box).toHaveCount(0);
  await expect(layer).not.toHaveAttribute("transform", before ?? "");
  await button.click();
  await page.mouse.click(x, y);
  await expect(box).toHaveCount(0);
  await button.click();
  await box.fill("Jit");
  await expect(matches.getByRole("listitem")).toHaveCount(1);

  // Enter picks the first match, and the same press does not open the box again.
  await page.keyboard.press("Enter");
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(24\)$/);
  await expect(box).toHaveCount(0);
});

test.describe("search on a phone", () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true });

  test("the search and its matches stay on the screen", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("img", { name: "Universe map" })).toBeVisible();
    await page.getByRole("button", { name: "Search systems" }).tap();
    await page.getByLabel("Find a system").fill("Jit");
    const matches = page.getByRole("list", { name: "Matching systems" });
    await expect(matches).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel("Find a system")).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot("system-search-phone.png");
  });
});
