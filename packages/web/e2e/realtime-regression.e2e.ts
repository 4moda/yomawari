import { expect, test } from "@playwright/test";
import { appendIntelLog, useSyntheticLogFolder } from "./support/intel-logs";
import { logIn } from "./support/log-in";
import { logOut } from "./support/log-out";

test("closes the native WebSocket on logout", async ({ page }) => {
  await logIn(page);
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

test("the served map and Feed receive live kills across an upstream reset and sound each ID once", async ({
  page,
}) => {
  await logIn(page);
  await page.clock.install();
  await useSyntheticLogFolder(page);
  await page.addInitScript(() => {
    let notes = 0;
    Object.defineProperty(window, "playedNotes", { get: () => notes });
    // Observe the application's note scheduling without sending audio to the host.
    class CountingContext {
      state = "running";
      currentTime = 0;
      destination = {};
      createGain() {
        return {
          gain: { setValueAtTime: () => 0, linearRampToValueAtTime: () => 0 },
          connect: () => ({}),
        };
      }
      createOscillator() {
        return {
          frequency: { value: 0 },
          connect: (gain: object) => gain,
          start: () => {
            notes += 1;
          },
          stop: () => undefined,
        };
      }
    }
    Object.assign(window, { AudioContext: CountingContext });
  });
  const notes = () => page.evaluate(() => Reflect.get(window, "playedNotes") as number);
  await page.route("https://images.evetech.net/**", (route) => route.abort());
  await page.route("**/api/v1/characters/*/settings", (route) =>
    route.fulfill({
      json: {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    }),
  );
  await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
    route.fulfill({ json: { bridges: [] } }),
  );
  await page.route("**/api/v1/characters/*/location", (route) =>
    route.fulfill({ json: { systemId: 30000142 } }),
  );
  await page.route("**/api/v1/characters/*/contact-lists", (route) =>
    route.fulfill({ json: { contactLists: [] } }),
  );
  await page.route(/\/api\/v1\/characters\/\d+$/, (route) =>
    route.fulfill({ json: { corporationId: 98000001, allianceId: null } }),
  );
  let snapshots = 0;
  await page.route("**/killmails/v1/latest.json", (route) => {
    snapshots += 1;
    const now = Date.now();
    const since = new Date(now - 30 * 60_000).toISOString();
    return route.fulfill({
      json: {
        v: 1,
        generatedAt: new Date(now).toISOString(),
        lastSequence: 50000,
        lastCursor: 50000,
        names: {},
        tickers: {},
        killmails: [],
        coverage: { since, collectingSince: since, caughtUp: true, gaps: [] },
      },
    });
  });

  const connecting = page.waitForEvent("websocket", {
    predicate: (socket) => new URL(socket.url()).searchParams.has("ticket"),
  });
  await page.goto("/");
  const socket = await connecting;
  await appendIntelLog(
    page,
    "Local",
    [
      {
        speaker: "EVE System",
        text: "Channel changed to Local : Jita",
        time: new Date().toISOString(),
      },
    ],
    90000001,
  );
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Choose the Chatlogs folder" }).click();
  await page.getByRole("button", { name: "Close settings" }).click();
  // Read from the Local log, not from ESI.
  await expect(page.getByRole("button", { name: "Refresh location" })).toHaveCount(0);
  const feed = page.getByRole("region", { name: "Recent reports" });
  await expect(feed).toContainText("No reports in the last 10 minutes.");
  const publish = async (sequence: number, cursor: number, id: number, replay = false) => {
    const frame = socket.waitForEvent("framereceived");
    expect(
      (
        await page.request.post(
          `/api/test/killmails/${String(sequence)}/${String(id)}?cursor=${String(cursor)}&replay=${replay ? "1" : "0"}`,
        )
      ).status(),
    ).toBe(204);
    await frame;
  };

  await publish(101, 50001, 51001);
  await expect(feed).toContainText("Stream Pilot 101");
  await expect(
    page.getByRole("img", { name: "Universe map" }).locator('[data-system="30000142"]'),
  ).toBeVisible();
  await expect.poll(notes).toBe(4);
  await page.clock.fastForward(61_000);
  await publish(102, 50002, 51001);
  await expect(feed).toContainText("Stream Pilot 102");
  expect(await notes()).toBe(4);
  await publish(99, 50003, 51003, true);
  await expect(feed).toContainText("Stream Pilot 99");
  expect(await notes()).toBe(4);
  await publish(103, 50004, 51002);
  await expect.poll(notes).toBe(8);
  expect(snapshots).toBe(1);

  const closed = socket.waitForEvent("close");
  await logOut(page);
  await closed;
  await expect(feed).toHaveCount(0);
});
