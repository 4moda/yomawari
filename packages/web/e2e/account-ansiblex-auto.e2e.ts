import { expect, test, type Page } from "@playwright/test";

const path = "/api/v1/sessions/current/ansiblex-auto-sync";
const enabled = [
  "YOMAWARI_E2E_ACCOUNT_SWITCH",
  "YOMAWARI_E2E_ACCOUNT_STATIC_UNIVERSE",
  "YOMAWARI_E2E_ACCOUNT_ONLINE_ROSTER",
  "YOMAWARI_E2E_ACCOUNT_PREFERENCES",
  "YOMAWARI_E2E_ACCOUNT_ANSIBLEX_AUTO",
  "YOMAWARI_E2E_OFFLINE",
].every((name) => process.env[name] === "1");

async function returnToPreview(page: Page) {
  await page.evaluate(() => {
    const visibility = (value: DocumentVisibilityState) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    visibility("hidden");
    visibility("visible");
  });
}

test("automates Ansiblex for an unselected character with verified zero while the actor is offline", async ({
  page,
  baseURL,
}) => {
  test.skip(!enabled, "Requires isolated automatic Ansiblex fixture");
  if (!baseURL) throw new Error("Expected isolated fixture origin");
  const origin = new URL(baseURL).origin;
  const context = page.context();
  await context.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await context.routeWebSocket("**/*", (socket) => socket.close());
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(new URL(request.url()).pathname);
  });
  const accepted = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === path,
    );

  await page.goto("/");
  const first = accepted();
  await page.getByRole("link", { name: /log in/i }).click();
  expect((await first).status()).toBe(202);
  const panel = page.getByRole("region", { name: "Automatic Ansiblex synchronization" });
  const testPilot = panel.getByRole("listitem").filter({ hasText: "Test Pilot" });
  await expect(async () => {
    await returnToPreview(page);
    await expect(testPilot).toContainText("Last verified sync: 1 bridge", { timeout: 300 });
  }).toPass();
  await expect(page.getByTestId("pilot-marker")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Sync/ })).toHaveCount(0);

  const afterAdd = accepted();
  await page.getByLabel("Characters: Test Pilot").click();
  await page.getByRole("button", { name: "Add character" }).click();
  expect((await afterAdd).status()).toBe(202);
  const secondPilot = panel.getByRole("listitem").filter({ hasText: "Second Pilot" });
  await expect(async () => {
    await returnToPreview(page);
    await expect(secondPilot).toContainText("Last verified sync: 0 bridges", { timeout: 300 });
  }).toPass();
  await expect(testPilot).toContainText("Required scopes present");
  await expect(secondPilot).toContainText("Required scopes present");
  await expect(page.getByLabel("Characters: Test Pilot")).toBeVisible();
  await expect(page.getByText("Current location: Jita")).toBeVisible();
  const successStamp = await secondPilot.locator("time").getAttribute("datetime");
  expect(successStamp).not.toBeNull();

  expect((await context.request.post(path, { headers: { Origin: origin } })).status()).toBe(202);
  await returnToPreview(page);
  await expect(secondPilot.locator("time")).toHaveAttribute("datetime", successStamp ?? "");
  expect(posts.filter((candidate) => candidate === path)).toHaveLength(2);
  expect(
    posts.filter((candidate) => /\/active-character$|\/jump-bridges\/sync$/.test(candidate)),
  ).toEqual([]);

  await page.getByLabel("Characters: Test Pilot").click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect((await context.request.get(path)).status()).toBe(401);
});
