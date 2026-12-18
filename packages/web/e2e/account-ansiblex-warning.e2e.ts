import { expect, test } from "@playwright/test";

const enabled = [
  "YOMAWARI_E2E_ACCOUNT_SWITCH",
  "YOMAWARI_E2E_ACCOUNT_STATIC_UNIVERSE",
  "YOMAWARI_E2E_ACCOUNT_ONLINE_ROSTER",
  "YOMAWARI_E2E_ACCOUNT_PREFERENCES",
  "YOMAWARI_E2E_ACCOUNT_BRIDGE_WARNING",
].every((name) => process.env[name] === "1");

test.use({ hasTouch: true, serviceWorkers: "block" });

test("explains mixed verified Ansiblex detection from the map with mouse, keyboard and touch", async ({
  page,
  baseURL,
}) => {
  test.skip(!enabled, "Requires the isolated Ansiblex warning account fixture");
  if (!baseURL) throw new Error("Expected the isolated preview origin");
  const origin = new URL(baseURL).origin;
  await page
    .context()
    .route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
  await page.context().routeWebSocket("**/*", () => undefined);
  const syncs: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/jump-bridges/sync")) syncs.push(request.url());
  });
  await page.goto("/");
  await page.getByRole("link", { name: /log in/i }).click();
  await expect(page.getByTestId("pilot-marker")).toHaveText(/Test Pilot/);
  const glyph = page.getByTestId("roster-bridge-warning");
  await expect(glyph).toHaveCount(0);
  await page.getByLabel("Characters: Test Pilot").click();
  const added = page.waitForEvent(
    "framenavigated",
    (frame) => frame === page.mainFrame() && new URL(frame.url()).pathname === "/",
  );
  await page.getByRole("button", { name: "Add character" }).click();
  await added;
  await expect(page.getByTestId("pilot-marker")).toHaveCount(2);
  await expect(glyph).toBeInViewport();
  const reason = page.getByRole("region", { name: "Ansiblex detection differences" });
  await glyph.hover();
  await expect(reason).toContainText("Test Pilot: Detected in last successful sync");
  await expect(reason).toContainText("Second Pilot: Not detected in last successful sync");
  await expect(reason).toContainText("Detection does not confirm travel access");
  await page.mouse.move(0, 0);
  await expect(reason).toHaveCount(0);

  const keyboard = page.getByRole("button", {
    name: /Jita to Perimeter: detected for some characters only/,
  });
  await keyboard.focus();
  await expect(reason).toBeVisible();
  await keyboard.press("Escape");
  await expect(reason).toHaveCount(0);
  await glyph.tap();
  await expect(reason).toBeVisible();
  await reason.getByRole("button", { name: "Close Ansiblex explanation" }).click();
  await expect(reason).toHaveCount(0);
  expect(syncs).toEqual([]);
});
