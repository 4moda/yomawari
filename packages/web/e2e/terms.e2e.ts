import { TERMS_VERSION } from "@yomawari/shared/terms";
import { expect, mockEventStream, test } from "./support/browser.fixture";

const session = {
  characterId: 91000001,
  characterName: "Some Pilot",
  scopes: [],
  createdAt: "2026-12-08T12:00:00.000Z",
  expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
};

// The answers are mocked: the E2E server's pilot is shared by the tests that run at the same time.
test("the terms come before the map, once, and nothing of the pilot's is read until then", async ({
  page,
}) => {
  let acceptedTermsVersion: string | null = "2000-01-01";
  let acceptable = false;
  const pilotRequests: string[] = [];
  const sockets: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/v1/characters") && !path.endsWith("/terms-acceptance"))
      pilotRequests.push(path);
  });
  page.on("websocket", (socket) => sockets.push(socket.url()));
  await page.route("**/api/v1/sessions/current", (route) =>
    route.fulfill({
      json: { loginAvailable: true, eventStream: mockEventStream, session, acceptedTermsVersion },
    }),
  );
  await page.route("**/api/v1/characters/91000001/terms-acceptance", async (route) => {
    if (!acceptable) return route.fulfill({ status: 503 });
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataJSON()).toEqual({ version: TERMS_VERSION });
    acceptedTermsVersion = TERMS_VERSION;
    return route.fulfill({
      json: { version: TERMS_VERSION, acceptedAt: "2026-12-23T12:00:00.000Z" },
    });
  });

  await page.goto("/map");
  const dialog = page.getByRole("dialog", { name: "Terms of use" });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "Search systems" })).toHaveCount(0);
  await expect(page).toHaveScreenshot("terms-page.png");
  const agree = dialog.getByRole("button", { name: "I agree" });

  // Only the text scrolls, by the keyboard too, and the dialog cannot be put aside.
  const text = dialog.getByRole("region", { name: "Terms of use" });
  await expect(text).toBeFocused();
  await page.keyboard.press("End");
  await expect(dialog.getByRole("link", { name: "Open GitHub Discussions" })).toBeInViewport();
  await expect(agree).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 300);
  await expect(dialog).toBeVisible();
  await expect(page).toHaveScreenshot("terms-page-end.png");

  await page.setViewportSize({ width: 390, height: 844 });
  await text.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(agree).toBeInViewport({ ratio: 1 });
  await expect(page).toHaveScreenshot("terms-page-narrow.png");
  await page.setViewportSize({ width: 1280, height: 720 });
  expect(pilotRequests).toEqual([]);
  expect(sockets).toEqual([]);

  await agree.click();
  await expect(page.getByRole("alert")).toContainText("Could not save your answer");
  await expect(page.getByRole("button", { name: "Search systems" })).toHaveCount(0);

  acceptable = true;
  await agree.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Search systems" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Search systems" })).toBeVisible();
  await expect(agree).toHaveCount(0);
});

test("a pilot who does not agree can log out", async ({ page }) => {
  await page.route("**/api/v1/sessions/current", (route) =>
    route.request().method() === "DELETE"
      ? route.fulfill({ status: 204 })
      : route.fulfill({ json: { loginAvailable: true, session, acceptedTermsVersion: null } }),
  );
  await page.goto("/map");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toBeFocused();
});

test("the terms can be read again from the settings, which changes nothing", async ({ page }) => {
  const changes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && /terms-acceptance|sessions/.test(request.url()))
      changes.push(request.url());
  });
  await page.goto("/map");
  await page.getByRole("banner").getByRole("link", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "General" }).click();
  const open = settings.getByRole("button", { name: "Terms of use" });
  const terms = page.getByRole("dialog", { name: "Terms of use" });
  const close = terms.getByRole("button", { name: "Close" });

  await open.click();
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(terms.getByRole("button")).toHaveCount(1);
  await page.mouse.move(0, 0);
  await expect(terms).toHaveScreenshot("terms-read.png");
  for (const leave of [
    () => close.click(),
    () => page.keyboard.press("Escape"),
    () => page.mouse.click(5, 300),
  ]) {
    if (await terms.isHidden()) await open.click();
    await leave();
    await expect(terms).toHaveCount(0);
    await expect(settings).toBeVisible();
    await expect(open).toBeFocused();
  }
  expect(changes).toEqual([]);
});

test("the saved data is deleted after a confirmation, and a failure can be tried again", async ({
  page,
}) => {
  let failing = true;
  await page.route("**/api/v1/characters/90000001/saved-data", (route) => {
    expect(route.request().method()).toBe("DELETE");
    return route.fulfill(
      failing
        ? { status: 500, json: { error: { code: "internal", message: "failed" } } }
        : { status: 204 },
    );
  });
  await page.goto("/map");
  await page.evaluate(() => {
    localStorage.setItem("yomawari.follow-player", "off");
  });
  await page.getByRole("banner").getByRole("link", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "General" }).click();
  await dialog.getByRole("button", { name: "Delete my saved data" }).click();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.mouse.move(0, 0);
  await expect(dialog).toHaveScreenshot("delete-saved-data.png");

  const remove = dialog.getByRole("button", { name: "Delete and log out" });
  await remove.click();
  await expect(dialog.getByRole("alert")).toContainText("Not everything was deleted");
  expect(await page.evaluate(() => localStorage.getItem("yomawari.follow-player"))).toBe("off");

  failing = false;
  await remove.click();
  await expect(page.getByText("Your saved data was deleted.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Log in with EVE Online" })).toBeFocused();
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => /^(yomawari|intel-deck)\./.test(key)),
    ),
  ).toEqual([]);
});
