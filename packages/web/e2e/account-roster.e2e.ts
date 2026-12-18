import { expect, test, type Page } from "@playwright/test";

async function keepRequestsLocal(page: Page, baseURL: string | undefined) {
  if (!baseURL) throw new Error("Expected the isolated local E2E origin");
  const localOrigin = new URL(baseURL).origin;
  // The actual roster/SSO paths use the local test server; no public portrait requests.
  await page.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === localOrigin ? route.continue() : route.abort(),
  );
}

test("adds a character through local fake SSO and keeps the original character active", async ({
  page,
  baseURL,
}) => {
  test.skip(
    process.env["YOMAWARI_E2E_ACCOUNT_ROSTER"] !== "1",
    "Requires the opt-in local fake SSO server",
  );
  await keepRequestsLocal(page, baseURL);
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();

  const portrait = page.locator("summary").filter({ hasText: "Test Pilot" });
  await expect(portrait).toHaveAccessibleName("Characters: Test Pilot");
  await portrait.focus();
  await page.keyboard.press("Enter");
  const list = page.getByRole("list", { name: "Characters" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByText("Current", { exact: true })).toBeVisible();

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
});

test("default header logs in and out without exposing or fetching a roster", async ({
  page,
  baseURL,
}) => {
  test.skip(process.env["YOMAWARI_E2E_ACCOUNT_ROSTER"] === "1", "Exercises the default server");
  await keepRequestsLocal(page, baseURL);
  const rosterRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/sessions/current/characters")
      rosterRequests.push(request.method());
  });
  await page.goto("/");
  const login = page.getByRole("link", { name: /log in/i });
  await login.click();
  await expect(page.getByRole("banner")).toContainText("Test Pilot");
  await expect(page.getByLabel("Characters: Test Pilot")).toHaveCount(0);
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(login).toBeFocused();
  expect(rosterRequests).toEqual([]);
});
