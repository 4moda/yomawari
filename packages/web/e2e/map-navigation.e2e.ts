import type { UniverseFile } from "@yomawari/shared/universe";
import { expect, test } from "./support/browser.fixture";
import { openSearch } from "./support/system-search";

test("the universe map draws the whole universe and zooms with the buttons", async ({ page }) => {
  await page.goto("/");

  const map = page.getByRole("img", { name: "Universe map" });
  await expect(map).toBeVisible();
  // Performance tiles may change the SVG path count, never the number of drawn gates and dots.
  const universe = (await (await page.request.get("/data/universe.json")).json()) as UniverseFile;
  const mapped = new Set(
    universe.systems
      .filter(
        ({ securityBand, universeMap }) => universeMap !== null && securityBand !== "wormhole",
      )
      .map(({ id }) => id),
  );
  const gateCount = universe.stargates.filter(
    ({ from, to }) => mapped.has(from) && mapped.has(to),
  ).length;
  const counts = await map.locator("path").evaluateAll((paths) => {
    const d = paths.map((p) => p.getAttribute("d") ?? "").join("");
    return { gates: d.split("L").length - 1, dots: d.split("h0").length - 1 };
  });
  expect(counts).toEqual({ gates: gateCount, dots: mapped.size });
  // Region names when zoomed out (decorative text over the picture).
  await expect(map.getByText("The Forge", { exact: true })).toBeVisible();
  // The map starts two zoom steps in from the whole universe.
  const layer = map.locator("g").first();
  await expect(layer).toHaveAttribute("transform", /scale\(2\.25\)$/);
  await expect(page.getByRole("region", { name: "Recent reports" })).toContainText(
    "No reports in the last 10 minutes.",
  );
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

  await page.getByRole("button", { name: "Show the whole map" }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(1\)$/);
  await page.getByRole("button", { name: "Reset zoom" }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(24\)$/);
  await page.getByRole("button", { name: "Show the whole map" }).click();
  await expect(layer).toHaveAttribute("transform", /scale\(1\)$/);
  // Eight presses reach about 25.6x.
  for (let i = 0; i < 8; i++) await zoomIn.click();
  await expect(layer).toHaveAttribute("transform", /scale\(25\.62890625\)$/);
  await expect(map.getByText("Ashab", { exact: true })).toBeVisible();

  // One wheel notch is one press; the cursor grabs while the left button is held.
  const scale = async () =>
    Number(/scale\(([\d.]+)\)/.exec((await layer.getAttribute("transform")) ?? "")?.[1]);
  const box = await map.boundingBox();
  if (box === null) throw new Error("the map is not drawn");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -100);
  await expect.poll(scale).toBeCloseTo(38.44);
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
