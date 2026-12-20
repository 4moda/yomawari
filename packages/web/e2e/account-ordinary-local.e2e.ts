import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const enabled = process.env["YOMAWARI_E2E_ORDINARY_LOCAL_ACCOUNT"] === "1";
const mePath = "/api/v1/sessions/current";

async function onlyLocal(context: BrowserContext, origin: string) {
  await context.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
}

async function sessionCookie(context: BrowserContext) {
  const session = (await context.cookies()).find(({ name }) => name === "yomawari_session");
  if (!session?.httpOnly) throw new Error("Expected an isolated HttpOnly session cookie");
  return session.value;
}

async function openRoster(page: Page, name: string) {
  await page.getByLabel(`Characters: ${name}`).click();
  return page.getByRole("list", { name: "Characters" });
}

async function returnFromSso(page: Page, action: string) {
  const done = page.waitForEvent(
    "framenavigated",
    (frame) => frame === page.mainFrame() && new URL(frame.url()).pathname === "/",
  );
  await page.getByRole("button", { name: action, exact: true }).click();
  await done;
}

async function checkSocket(page: Page) {
  const reply = await page.request.get(mePath);
  const { eventStream } = (await reply.json()) as {
    eventStream?: { sessionBound?: boolean; url: string };
  };
  expect(eventStream?.sessionBound).toBe(true);
  if (!eventStream) throw new Error("Standard local stream ticket not supplied");
  const url = new URL(eventStream.url);
  expect(url.hostname).toBe("localhost");
  expect(url.protocol).toBe("ws:");
  const opened = await page.evaluate(
    (endpoint) =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(endpoint);
        const limit = window.setTimeout(() => {
          ws.close();
          resolve(false);
        }, 5_000);
        ws.onopen = () => {
          window.clearTimeout(limit);
          ws.close();
          resolve(true);
        };
        ws.onerror = () => {
          window.clearTimeout(limit);
          resolve(false);
        };
      }),
    url.href,
  );
  expect(opened).toBe(true);
}

test("sets up and adds a second pilot from the normal local Map and Feed", async ({
  browser,
  page,
  baseURL,
}) => {
  test.skip(!enabled, "Uses the explicit ordinary-local fake SSO fixture");
  if (!baseURL) throw new Error("Expected an isolated browser origin");
  const origin = new URL(baseURL).origin;
  await onlyLocal(page.context(), origin);
  await page.goto("/#/");
  await page.getByRole("link", { name: /log in/i }).click();
  const feed = page.getByRole("region", { name: "Recent reports" });
  await expect(feed).toBeVisible();
  const follow = page.getByRole("button", { name: "Follow my location" });
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  await follow.click();
  const sort = feed.getByRole("combobox", { name: "Sort" });
  await expect(sort).toBeEnabled();
  await sort.selectOption("newest");
  const legacyCookie = await sessionCookie(page.context());

  await openRoster(page, "Test Pilot");
  await returnFromSso(page, "Set up multiple characters");
  await expect(page.getByText("Local character switch preview")).toHaveCount(0);
  const roster = await openRoster(page, "Test Pilot");
  await expect(page.getByRole("button", { name: "Add character" })).toBeVisible();
  const enrolledCookie = await sessionCookie(page.context());
  expect(enrolledCookie === legacyCookie).toBe(false);

  await returnFromSso(page, "Add character");
  await expect(page.getByLabel("Characters: Test Pilot")).toBeVisible();
  await openRoster(page, "Test Pilot");
  await expect(roster.getByRole("listitem")).toHaveCount(2);
  await expect(roster.getByText("Second Pilot", { exact: true })).toBeVisible();
  await expect(roster.getByRole("button", { name: /switch to/i })).toHaveCount(0);
  expect((await sessionCookie(page.context())) === enrolledCookie).toBe(true);
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  await expect(sort).toHaveValue("newest");
  await checkSocket(page);

  const secondBrowser = await browser.newContext({ baseURL: origin });
  try {
    await onlyLocal(secondBrowser, origin);
    const second = await secondBrowser.newPage();
    await second.goto("/#/");
    await second.getByRole("link", { name: /log in/i }).click();
    const secondMenu = await openRoster(second, "Second Pilot");
    await expect(secondMenu.getByText("Test Pilot", { exact: true })).toBeVisible();
    const settings = await second.request.get("/api/v1/characters/90000002/settings");
    expect(settings.ok()).toBe(true);
    expect(await settings.json()).toMatchObject({
      intelChannels: ["Fixture example"],
      watchRange: 4,
    });
    await checkSocket(second);
    await second.getByRole("button", { name: "Log out", exact: true }).click();
    await expect(second.getByRole("link", { name: /log in/i })).toBeVisible();
    const stillSignedIn = await page.request.get(mePath);
    expect(await stillSignedIn.json()).toMatchObject({ session: { characterId: 90000001 } });
    await checkSocket(page);
  } finally {
    await secondBrowser.close();
  }
});
