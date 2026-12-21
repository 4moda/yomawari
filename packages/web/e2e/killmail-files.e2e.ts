import { expect, test } from "@playwright/test";

test("the preview proxies killmail files to the authenticated server", async ({ request }) => {
  const response = await request.get("/killmails/v1/latest.json");
  expect(response.status()).toBe(401);
  expect(await response.json()).toMatchObject({ error: { code: "unauthorized" } });
  const login = await request.get("/api/auth/login");
  expect(login.ok()).toBe(true);
  const session = await request.get("/api/v1/sessions/current");
  expect(await session.json()).toMatchObject({ session: { characterName: "Test Pilot" } });
  expect((await request.get("/killmails/v1/latest.json")).status()).toBe(404);
  const history = await request.get("/killmails/v1/systems/30000142/history.json");
  expect(history.status()).toBe(200);
  expect(await history.json()).toMatchObject({
    v: 1,
    systemId: 30000142,
    killmails: [],
    names: {},
    tickers: {},
  });
});
