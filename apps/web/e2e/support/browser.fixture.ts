import { expect, test as base } from "@playwright/test";

export { expect };

// A selected system asks for its statistics, killmails and sovereignty, which would reach ESI and
// zKillboard through the E2E server. Nothing happened anywhere, unless a test says otherwise.
export const test = base.extend({
  page: async ({ page }, use) => {
    // Log in through the real API and Vite proxy, using the fake provider. Scenarios that need
    // another character can still return their own session and data through page.route.
    expect((await page.request.get("/api/auth/login")).ok()).toBe(true);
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
    await page.route("**/api/v1/system-activities", (route) =>
      route.fulfill({ json: { systems: [], observedAt } }),
    );
    await page.route("**/killmails/v1/latest.json", (route) =>
      route.fulfill({
        json: {
          v: 1,
          generatedAt: observedAt,
          names: {},
          tickers: {},
          killmails: [],
          coverage: {
            since: "2026-12-12T11:00:00.000Z",
            collectingSince: "2026-12-12T11:00:00.000Z",
            caughtUp: true,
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
    await page.route("**/api/activity/recent-kills?*", (route) =>
      route.fulfill({
        json: {
          kills: [],
          records: [],
          recordsTruncated: false,
          since: "2026-12-12T11:30:00.000Z",
          truncated: false,
          personalized: true,
          observedAt,
        },
      }),
    );
    await page.route("**/api/intel/reports?*", (route) =>
      route.fulfill({ json: { reports: [], personalized: true, observedAt } }),
    );
    await page.route("**/api/v1/sovereignties", (route) =>
      route.fulfill({ json: { sovereignties: [] } }),
    );
    // Most cases do not need ESI location data; specific tests override this response.
    await page.route("**/api/v1/characters/*/location", (route) =>
      route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "down" } } }),
    );
    await use(page);
  },
});
