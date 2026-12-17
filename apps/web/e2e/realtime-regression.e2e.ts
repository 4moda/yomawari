import { expect, test } from "@playwright/test";

test("closes the native WebSocket on logout", async ({ page }) => {
  expect((await page.request.get("/api/auth/login")).ok()).toBe(true);
  await page.goto("/licenses.txt");
  const session = await page.request.get("/api/v1/sessions/current");
  expect(session.ok()).toBe(true);
  const data = (await session.json()) as { eventStream?: { url: string } };
  expect(data.eventStream?.url).toBeTruthy();

  const result = await page.evaluate(async (url) => {
    const ws = new WebSocket(url);
    const opened = await Promise.race([
      new Promise<string>((resolve) => {
        ws.onopen = () => {
          resolve("open");
        };
        ws.onerror = () => {
          resolve("error");
        };
      }),
      new Promise<string>((resolve) =>
        setTimeout(() => {
          resolve("timeout");
        }, 6000),
      ),
    ]);
    if (opened !== "open") return { opened };
    const closed = new Promise<string>((resolve) => {
      ws.onclose = () => {
        resolve("closed");
      };
    });
    const response = await fetch("/api/v1/sessions/current", { method: "DELETE" });
    return {
      opened,
      status: response.status,
      closed: await Promise.race([
        closed,
        new Promise<string>((resolve) =>
          setTimeout(() => {
            resolve("close timeout");
          }, 6000),
        ),
      ]),
    };
  }, data.eventStream?.url ?? "");
  expect(result).toEqual({ opened: "open", status: 204, closed: "closed" });
});
