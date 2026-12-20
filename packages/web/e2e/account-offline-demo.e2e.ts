import { expect, test } from "@playwright/test";

const mode = process.env["YOMAWARI_E2E_ACCOUNT_DEMO"];
const webOrigin = "http://localhost:4289";
const workerPath = "/__offline-demo-worker-check.js";
const wsPath = "/__offline-demo-socket-check";
const httpProbe = "https://blocked.invalid/offline-demo-check";

test.use({ serviceWorkers: "block" });

test("offline account interactive verification", async ({ page, context, baseURL, headless }) => {
  test.skip(mode !== "manual" && mode !== "smoke", "Explicit offline demo only");
  if (
    headless ||
    baseURL !== webOrigin ||
    process.env["YOMAWARI_E2E_API_PORT"] !== "3189" ||
    process.env["YOMAWARI_NO_ENV_FILE"] !== "1" ||
    process.env["YOMAWARI_E2E_OFFLINE"] !== "1" ||
    process.env["YOMAWARI_E2E_ACCOUNT_SWITCH"] !== "1" ||
    process.env["YOMAWARI_E2E_ACCOUNT_STATIC_UNIVERSE"] !== "1" ||
    process.env["YOMAWARI_E2E_ACCOUNT_PREFERENCES"] !== "1" ||
    process.env["YOMAWARI_E2E_ACCOUNT_LATEST_SNAPSHOT"] === "1"
  ) {
    throw new Error("Use the documented headed offline demo on ports 3189 and 4289.");
  }

  let httpBlocked = false;
  let wsClosed = false;
  let workerRequested = false;
  await context.route(/^https?:/, (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== webOrigin) {
      httpBlocked ||= url.href === httpProbe;
      return route.abort();
    }
    workerRequested ||= url.pathname === workerPath;
    return route.continue();
  });
  await context.routeWebSocket(/.*/, (route) => {
    wsClosed ||= new URL(route.url()).pathname === wsPath;
    // Never connectToServer(), including for loopback sockets.
    return route.close();
  });

  await page.goto("/");
  await page.getByRole("link", { name: "Log in" }).click();
  const alpha = page.getByLabel("Characters: Test Pilot");
  const bravo = page.getByLabel("Characters: Second Pilot");
  await alpha.click();
  const added = page.waitForEvent(
    "framenavigated",
    (frame) => frame === page.mainFrame() && new URL(frame.url()).pathname === "/",
  );
  await page.getByRole("button", { name: "Add character" }).click();
  await added;
  await expect(page.getByText("Current location: Jita")).toBeVisible();
  const bridges = page.getByRole("region", { name: "Ansiblex jump bridges" });
  await expect(bridges).toBeVisible();
  await alpha.click();
  await expect(page.getByRole("list", { name: "Characters" }).getByRole("listitem")).toHaveCount(2);
  await page.keyboard.press("Escape");

  if (mode === "manual") {
    test.setTimeout(0);
    await page.pause();
    return;
  }

  const workerBlocked = page.waitForEvent(
    "console",
    (message) =>
      message.type() === "warning" &&
      message.text().includes("Service Worker registration blocked"),
  );
  expect(
    await page.evaluate(
      async ({ httpProbe, workerPath, wsPath }) => {
        const http = await fetch(httpProbe).then(
          () => true,
          () => false,
        );
        const socket = new WebSocket("ws://" + location.host + wsPath);
        const closed = await new Promise<boolean>((resolve) => {
          socket.addEventListener(
            "close",
            () => {
              resolve(true);
            },
            { once: true },
          );
          window.setTimeout(() => {
            resolve(false);
          }, 1000);
        });
        await navigator.serviceWorker.register(workerPath).catch(() => null);
        const registrations = await navigator.serviceWorker.getRegistrations();
        return { http, closed, workers: registrations.length };
      },
      { httpProbe, workerPath, wsPath },
    ),
  ).toEqual({ http: false, closed: true, workers: 0 });
  expect(httpBlocked).toBe(true);
  expect(wsClosed).toBe(true);
  expect(workerRequested).toBe(false);
  await workerBlocked;
  expect(context.serviceWorkers()).toEqual([]);

  const sync = bridges.getByRole("button", { name: "Sync from ESI" });
  const rows = bridges.getByRole("listitem");
  await sync.click();
  await expect(bridges.getByRole("status")).toHaveText("Jump bridges synced.");
  await expect(rows).toHaveCount(0);
  await alpha.click();
  await page.getByRole("button", { name: "Switch to Second Pilot" }).click();
  await expect(page.getByText("Current location: Amarr")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await sync.click();
  await expect(bridges.getByRole("status")).toHaveText("Jump bridges synced.");
  await expect(rows).toHaveCount(0);
  await bravo.click();
  await page.getByRole("button", { name: "Switch to Test Pilot" }).click();
  await expect(rows).toHaveCount(0);
  await alpha.click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("link", { name: "Log in" })).toBeVisible();
});
