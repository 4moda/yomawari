import { expect, test } from "@playwright/test";

test("the app page loads and the server answers through the /api proxy", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "yomawari" })).toBeVisible();

  const health = await page.request.get("/api/health");
  expect(await health.json()).toEqual({ status: "ok" });
  const universe = await page.request.get("/data/universe.json");
  expect(universe.headers()["content-type"]).toContain("application/json"); // not the HTML fallback

  // Nothing on the page depends on the time yet. Mask such parts here when they appear.
  await expect(page).toHaveScreenshot("app-page.png", { fullPage: true });
});

test("the auth API answers through the proxy, with login off when SSO is not configured", async ({
  page,
}) => {
  // The E2E server runs without EVE SSO settings, so nothing here reaches CCP.
  const me = await page.request.get("/api/auth/me");
  expect(await me.json()).toEqual({ character: null, loginAvailable: false });

  const login = await page.request.get("/api/auth/login", { maxRedirects: 0 });
  expect(login.status()).toBe(503);

  // So the header shows neither the login link nor a character.
  await page.goto("/");
  await expect(page.getByRole("banner").getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(0);

  // A log out from the page goes through the Vite proxy and passes the server's origin check.
  expect(
    await page.evaluate(() => fetch("/api/auth/logout", { method: "POST" }).then((r) => r.status)),
  ).toBe(200);
});

test("the header shows the logged-in character and logs out (server and CCP mocked)", async ({
  page,
}) => {
  // No real login: the browser's calls are answered here. The portrait would come from CCP's
  // image server, so a plain square stands in for it (and keeps the screenshot stable).
  let character: { id: number; name: string } | null = { id: 91000001, name: "Some Pilot" };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ json: { character, loginAvailable: true } }),
  );
  await page.route("**/api/auth/logout", (route) => {
    character = null;
    return route.fulfill({ json: { character, loginAvailable: true } });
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
  await expect(page).toHaveScreenshot("header-logged-in.png", { fullPage: true });

  await banner.getByRole("button", { name: "Log out" }).click();
  await expect(banner.getByRole("link", { name: "Log in with EVE Online" })).toHaveAttribute(
    "href",
    "/api/auth/login",
  );
  await expect(banner.getByText("Some Pilot", { exact: true })).toHaveCount(0);
  await expect(banner.getByRole("link", { name: "Log in with EVE Online" })).toBeFocused();
  await page.mouse.move(0, 0); // off the link, which the click left hovered
  await expect(page).toHaveScreenshot("header-logged-out.png", { fullPage: true });
});

test("searching for Jita and picking it loads its neighbourhood", async ({ page }) => {
  await page.goto("/");

  await page.getByLabel("Find a system").fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();

  // The committed star map is static, so the neighbourhood (and the screenshot) is stable.
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("Jita 0.9");
  await expect(page.getByText(/^\d+ systems in a 3-jump range$/)).toBeVisible();
  await expect(page).toHaveScreenshot("map-jita.png", { fullPage: true });
});

test("the map zooms with the buttons and the wheel, and a drag is not a click", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Find a system").fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("Jita 0.9");

  const jita = page.getByRole("button", { name: "Jita", exact: true });
  const before = await jita.boundingBox();
  // Two presses (1.5x each), then one wheel step over Jita (zooms around the pointer).
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  const dot = await jita.locator("circle").last().boundingBox();
  if (dot === null) throw new Error("the map is not drawn");
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.wheel(0, -100);
  await expect(page).toHaveScreenshot("map-jita-zoomed.png", { fullPage: true });

  // Drag a system up and left: the map pans with it, so the button is let go over the same
  // system. A click there would re-centre (a new neighbourhood request); a drag must not.
  const loads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/map/neighborhood")) loads.push(request.url());
  });
  const perimeter = page.getByRole("button", { name: "Perimeter" }).locator("circle");
  const from = await perimeter.boundingBox();
  if (before === null || from === null) throw new Error("the map is not drawn");
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 40, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(500); // a re-centre would have asked for the map by now
  expect(loads).toEqual([]);
  await expect
    .poll(async () => {
      const box = await perimeter.boundingBox();
      return box === null ? null : [box.x - from.x, box.y - from.y].map(Math.round);
    })
    .toEqual([-40, -40]);

  await page.getByRole("button", { name: "Reset zoom" }).click();
  await expect.poll(() => jita.boundingBox()).toEqual(before);
});

test("the keyboard moves on the map with the arrows and keeps the focus after a re-centre", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Find a system").fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("Jita 0.9");

  // The zoom buttons come first; the next Tab enters the map at its centre, its one Tab stop.
  await page.getByRole("button", { name: "Reset zoom" }).focus();
  await page.keyboard.press("Tab");
  const centre = page.locator("svg [aria-current='location']");
  await expect(centre).toHaveAttribute("aria-label", "Jita");
  await expect(centre).toBeFocused();

  await page.keyboard.press("ArrowRight");
  const focused = page.locator("svg [tabindex='0']");
  await expect(focused).toBeFocused();
  await expect(focused).not.toHaveAttribute("aria-current");
  const name = await focused.getAttribute("aria-label");
  if (name === null) throw new Error("the focused system has no name");

  await page.keyboard.press("Enter");
  // The heading is the name, a space and the security status (no regex: names are not escaped).
  const heading = page.getByRole("heading", { level: 2 });
  await expect.poll(async () => (await heading.textContent())?.startsWith(`${name} `)).toBe(true);
  await expect(centre).toHaveAttribute("aria-label", name);
  await expect(centre).toBeFocused();

  // One more Tab leaves the map: no other system is a Tab stop.
  await page.keyboard.press("Tab");
  await expect(page.locator("svg :focus")).toHaveCount(0);
});

test("the universe map draws the whole universe and zooms with the buttons", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Universe" }).click();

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
  await expect(page).toHaveScreenshot("universe-map.png", { fullPage: true });

  // Five presses (1.5x each, about 7.6x) around the middle of the map: still region names only.
  // The zoom glides; the transform polls until it ends.
  const layer = map.locator("g").first();
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  for (let i = 0; i < 5; i++) await zoomIn.click();
  await expect(layer).toHaveAttribute("transform", /scale\(7\.59375\)$/);
  await expect(map.getByText("Heimatar", { exact: true })).toBeVisible();
  await expect(map.getByText("Ashab", { exact: true })).toHaveCount(0);

  // The sixth (about 11.4x) passes 16 / 1.5: every system name in view, no region names.
  await zoomIn.click();
  await expect(layer).toHaveAttribute("transform", /scale\(11\.390625\)$/);
  await expect(map.getByText("Heimatar", { exact: true })).toHaveCount(0);
  await expect(map.getByText("Ashab", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("universe-map-zoomed.png", { fullPage: true });

  // The reset goes to where the system names start (16 / 1.5), around the middle of the view.
  await page.getByRole("button", { name: "Reset zoom" }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(10\.66666/);
  await expect(map.getByText("Ashab", { exact: true })).toBeVisible();

  // One wheel notch is one press; the cursor grabs while the left button is held.
  const scale = async () =>
    Number(/scale\(([\d.]+)\)/.exec((await layer.getAttribute("transform")) ?? "")?.[1]);
  const box = await map.boundingBox();
  if (box === null) throw new Error("the map is not drawn");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -100);
  await expect.poll(scale).toBeCloseTo(16);
  // Over the zoom buttons (laid over the map) the wheel zooms the map too.
  await page.getByRole("button", { name: "Zoom in" }).hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(scale).toBeCloseTo(24);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const cursor = () => map.evaluate((svg) => getComputedStyle(svg).cursor);
  expect(await cursor()).toBe("grab");
  await page.mouse.down();
  expect(await cursor()).toBe("grabbing");
  // A drag, so the release is not a click that opens a system.
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2);
  await page.mouse.up();
  expect(await cursor()).toBe("grab");
});

test("the universe map finds a system with the search and opens a clicked one", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Universe" }).click();
  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map).toBeVisible();

  // The search is the keyboard path: it centres the map on the system at 16x, with a ring, and
  // stays in the universe view.
  await page.getByLabel("Find a system").fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(16\)$/);
  await expect(map.getByText("Jita", { exact: true })).toBeVisible();
  await expect(map.locator("circle")).toHaveCount(1);
  await expect(page.getByLabel("Jumps")).toHaveCount(0);
  await expect(page).toHaveScreenshot("universe-map-picked.png", { fullPage: true });

  // One press out (16 / 1.5, about 10.7x) still names the systems.
  const layer = map.locator("g").first();
  await page.getByRole("button", { name: "Zoom out" }).click();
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

  // Back to 16x on Jita by the search.
  await page.getByLabel("Find a system").fill("Jita");
  await page.getByRole("button", { name: /^Jita/ }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(16\)$/);

  // A click a few pixels from Perimeter's dot (its name hangs below it) opens its neighbourhood.
  const name = await map.getByText("Perimeter", { exact: true }).boundingBox();
  if (name === null) throw new Error("Perimeter is not named");
  await page.mouse.click(name.x + name.width / 2 + 3, name.y - 3);
  const heading = page.getByRole("heading", { level: 2 });
  await expect.poll(async () => (await heading.textContent())?.startsWith("Perimeter ")).toBe(true);
  await expect(map).toBeHidden();

  // Back to the universe view: the map kept its zoom, and the ring is on Perimeter now.
  await page.getByRole("button", { name: "Universe" }).click();
  await expect(map).toBeVisible();
  await expect(map.locator("g").first()).toHaveAttribute("transform", /scale\(16\)$/);
  const perimeter = await map.getByText("Perimeter", { exact: true }).boundingBox();
  const ring = await map.locator("circle").boundingBox();
  if (perimeter === null || ring === null) throw new Error("Perimeter or the ring is not drawn");
  // The ring is centred on the dot, which is at the top middle of the name hanging below it.
  expect(Math.abs(ring.x + ring.width / 2 - (perimeter.x + perimeter.width / 2))).toBeLessThan(3);
  expect(Math.abs(ring.y + ring.height / 2 - perimeter.y)).toBeLessThan(6);
});

test("the footer opens the about page with the CCP notice and the licences, and back", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("link", { name: "About and licences" }).click();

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
  await expect(page.getByLabel("Find a system")).toBeVisible();
});
