import { expect, test as base } from "@playwright/test";
import { logIn } from "./log-in";

export { expect };

export const mockEventStream = {
  url: "ws://killmails.test/",
  expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
};

// A selected system asks for its statistics, killmails and sovereignty, which would reach ESI and
// zKillboard through the E2E server. Nothing happened anywhere, unless a test says otherwise.
export const test = base.extend<{ guide: "open" | "closed"; analytics: "asks" | "refused" }>({
  // The first-time guide covers part of the feed; its own test opens it (test.use).
  guide: ["closed", { option: true }],
  // The question about usage statistics covers the bottom of the home page; its own test answers it.
  analytics: ["refused", { option: true }],
  page: async ({ page, guide, analytics }, use) => {
    if (analytics === "refused") {
      await page.addInitScript(() => {
        localStorage.setItem("yomawari.analytics", "refused");
      });
    }
    if (guide === "closed") {
      await page.addInitScript(() => {
        localStorage.setItem("yomawari.guide", "closed");
      });
    }
    // Snapshot scenarios are independent of events published by the native-socket tests.
    await page.routeWebSocket(
      /ws:\/\/(killmails\.test\/|localhost:\d+\/\?v=1&ticket=)/,
      () => undefined,
    );
    // The login goes through the real API and Vite proxy. Scenarios that need
    // another character can still return their own session and data through page.route.
    await logIn(page);
    await page.route("https://images.evetech.net/**", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#5fa8d3"/></svg>',
      }),
    );
    await page.route("**/api/v1/characters/*/jump-bridges", (route) =>
      route.fulfill({ json: { bridges: [] } }),
    );

    const observedAt = "2026-12-12T12:00:00.000Z";
    await page.route("**/data/activity.json", (route) =>
      route.fulfill({ json: { formatVersion: 1, systemActivities: [] } }),
    );
    await page.route("**/killmails/v1/latest.json", (route) =>
      route.fulfill({
        json: {
          v: 1,
          generatedAt: observedAt,
          lastSequence: 0,
          names: {},
          tickers: {},
          killmails: [],
          coverage: {
            since: "2026-12-12T11:00:00.000Z",
            collectingSince: "2026-12-12T11:00:00.000Z",
            updatedAt: observedAt,
            caughtUp: true,
            blockedUntil: null,
            gaps: [],
          },
        },
      }),
    );
    await page.route("**/killmails/v1/systems/*/history.json", (route) => {
      const systemId = Number(new URL(route.request().url()).pathname.split("/")[4]);
      return route.fulfill({ json: { v: 1, systemId, names: {}, tickers: {}, killmails: [] } });
    });
    await page.route("**/api/v1/characters/*/contact-lists", (route) =>
      route.fulfill({ json: { contactLists: [] } }),
    );
    await page.route(/\/api\/v1\/characters\/\d+$/, (route) =>
      route.fulfill({ json: { corporationId: 98000001, allianceId: null } }),
    );
    await page.route("**/api/v1/characters?*", (route) =>
      route.fulfill({ json: { pilotProfiles: [] } }),
    );
    const legacyIntelRequests: string[] = [];
    await page.route(/\/api\/(?:ingest\/events|intel\/reports)(?:\?|$)/, (route) => {
      legacyIntelRequests.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 500 });
    });
    await page.route("**/data/sovereignty.json", (route) =>
      route.fulfill({ json: { formatVersion: 1, sovereignties: [] } }),
    );
    // Most cases do not need ESI location data; specific tests override this response.
    await page.route("**/api/v1/characters/*/location", (route) =>
      route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "down" } } }),
    );
    await use(page);
    expect(legacyIntelRequests).toEqual([]);
  },
});
