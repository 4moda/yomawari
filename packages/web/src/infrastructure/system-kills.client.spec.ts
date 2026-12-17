import { describe, expect, it, vi } from "vitest";
import { loadSystemKills } from "./system-kills.client";

describe("loadSystemKills", () => {
  it("marks standings incomplete when the profile cannot be read", async () => {
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("sessions/current"))
        return Promise.resolve(Response.json({ session: { characterId: 200 } }));
      if (url.endsWith("contact-lists"))
        return Promise.resolve(Response.json({ contactLists: [] }));
      if (url.endsWith("/characters/200"))
        return Promise.resolve(new Response(null, { status: 503 }));
      if (url.endsWith("history.json")) return Promise.resolve(new Response(null, { status: 404 }));
      return Promise.resolve(
        Response.json({
          v: 1,
          names: {},
          tickers: {},
          killmails: [],
          generatedAt: "2026-12-09T09:00:00.000Z",
          coverage: {
            since: "2026-12-09T08:00:00.000Z",
            collectingSince: "2026-12-09T08:00:00.000Z",
            caughtUp: true,
            gaps: [],
          },
        }),
      );
    });
    expect(await loadSystemKills(fetchFn, 30000142)).toMatchObject({
      kind: "ok",
      value: { personalized: false },
    });
  });
  it("renews the session and retries a file rejected by the CDN", async () => {
    let latestCalls = 0;
    let sessions = 0;
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("sessions/current")) {
        sessions++;
        return Promise.resolve(Response.json({ session: null }));
      }
      if (url.endsWith("history.json")) return Promise.resolve(new Response(null, { status: 404 }));
      latestCalls++;
      if (latestCalls === 1) return Promise.resolve(new Response(null, { status: 403 }));
      return Promise.resolve(
        Response.json({
          v: 1,
          names: {},
          tickers: {},
          killmails: [],
          generatedAt: "2026-12-09T09:00:00.000Z",
          coverage: {
            since: "2026-12-09T08:00:00.000Z",
            collectingSince: "2026-12-09T08:00:00.000Z",
            caughtUp: true,
            gaps: [],
          },
        }),
      );
    });
    expect(await loadSystemKills(fetchFn, 30000142)).toMatchObject({ kind: "ok" });
    expect(sessions).toBe(2);
    expect(latestCalls).toBe(2);
  });

  it("resolves contacts and retains the highest sequence when files overlap", async () => {
    const victim = {
      characterId: 100,
      corporationId: 98000001,
      allianceId: null,
      shipTypeId: 587,
      shipGroupId: 1,
    };
    const kill = {
      id: 1,
      sequence: 1,
      systemId: 30000142,
      occurredAt: "2026-12-09T08:00:00.000Z",
      totalValue: 1,
      victim,
      attackers: [],
    };
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("sessions/current"))
        return Promise.resolve(Response.json({ session: { characterId: 200 } }));
      if (url.endsWith("contact-lists"))
        return Promise.resolve(
          Response.json({
            contactLists: [
              {
                source: "character",
                entries: [{ targetKind: "character", targetId: 100, standing: -10 }],
              },
            ],
          }),
        );
      if (url.endsWith("/characters/200"))
        return Promise.resolve(Response.json({ corporationId: 98000002, allianceId: null }));
      const common = { v: 1, names: {}, tickers: {} };
      if (url.endsWith("history.json"))
        return Promise.resolve(Response.json({ ...common, systemId: 30000142, killmails: [kill] }));
      return Promise.resolve(
        Response.json({
          ...common,
          killmails: [{ ...kill, sequence: 2, totalValue: 5 }],
          generatedAt: "2026-12-09T09:00:00.000Z",
          coverage: {
            since: "2026-12-09T07:00:00.000Z",
            collectingSince: "2026-12-09T07:00:00.000Z",
            caughtUp: true,
            gaps: [],
          },
        }),
      );
    });
    const result = await loadSystemKills(fetchFn, 30000142);
    expect(result).toMatchObject({
      kind: "ok",
      value: { personalized: true, kills: [{ totalValue: 5, victimStanding: "terrible" }] },
    });
  });
});
