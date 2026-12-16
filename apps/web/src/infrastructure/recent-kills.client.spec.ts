import { describe, expect, it, vi } from "vitest";
import { loadRecentKills } from "./recent-kills.client";

const ok = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const generatedAt = "2026-12-12T12:00:00.000Z";

function latestBody(overrides: Record<string, unknown> = {}) {
  return {
    v: 1,
    generatedAt,
    lastSequence: 10,
    names: {
      "10": "Victim Pilot",
      "20": "Attacker Pilot",
      "587": "Rifter",
      "629": "Rupture",
      "98000001": "Ally Corp",
      "98000002": "Enemy Corp",
    },
    tickers: { "98000001": "ALLY", "98000002": "ENMY" },
    killmails: [
      {
        id: 1001,
        sequence: 10,
        systemId: 30000142,
        occurredAt: "2026-12-12T11:55:00.000Z",
        totalValue: 10_000_000,
        victim: {
          characterId: 10,
          corporationId: 98000001,
          allianceId: null,
          shipTypeId: 587,
          shipGroupId: 25,
        },
        attackers: [
          {
            characterId: 20,
            corporationId: 98000002,
            allianceId: null,
            shipTypeId: 629,
            shipGroupId: 26,
          },
        ],
      },
    ],
    coverage: {
      since: "2026-12-12T11:00:00.000Z",
      collectingSince: "2026-12-12T11:00:00.000Z",
      updatedAt: generatedAt,
      caughtUp: true,
      blockedUntil: null,
      gaps: [],
    },
    ...overrides,
  };
}

describe("loadRecentKills", () => {
  it("assembles recent kills from latest.json and viewer standing", async () => {
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : "";
      if (url === "/api/v1/sessions/current") {
        return Promise.resolve(ok({ session: { characterId: 91000001 } }));
      }
      if (url === "/killmails/v1/latest.json") {
        return Promise.resolve(ok(latestBody()));
      }
      if (url === "/api/v1/characters/91000001") {
        return Promise.resolve(ok({ corporationId: 98000001, allianceId: null }));
      }
      if (url === "/api/v1/characters/91000001/contact-lists") {
        return Promise.resolve(
          ok({
            contactLists: [
              {
                source: "character",
                entries: [{ targetKind: "corporation", targetId: 98000002, standing: -10 }],
              },
            ],
          }),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    const result = await loadRecentKills(fetchFn, 10);

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.value.personalized).toBe(true);
    expect(result.value.since).toBe("2026-12-12T11:00:00.000Z");
    expect(result.value.observedAt).toBe(generatedAt);
    expect(result.value.kills).toHaveLength(1);
    expect(result.value.kills[0]).toMatchObject({
      systemId: 30000142,
      attackers: { playerCount: 1, friendlyCount: 0 },
      losses: { playerCount: 1, friendlyCount: 1 },
    });
    expect(result.value.records[0]).toMatchObject({
      killmailId: 1001,
      victim: { name: "Victim Pilot", ticker: "ALLY", standing: "friendly" },
      attackers: {
        playerCount: 1,
        pilots: [{ name: "Attacker Pilot", ticker: "ENMY", friendly: false }],
      },
    });
  });

  it.each(["profile", "contacts"])("recovers when the %s request stalls", async (stalled) => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    try {
      let reached!: () => void;
      const waiting = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const fetchFn = vi.fn<typeof fetch>((input, init) => {
        const url = typeof input === "string" ? input : "";
        if (url === "/api/v1/sessions/current")
          return Promise.resolve(ok({ session: { characterId: 91000001 } }));
        if (url === "/killmails/v1/latest.json") return Promise.resolve(ok(latestBody()));
        const isContacts = url.endsWith("/contact-lists");
        if ((stalled === "contacts") === isContacts) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new Error("aborted"));
            });
            reached();
          });
        }
        return Promise.resolve(
          isContacts ? ok({ contactLists: [] }) : ok({ corporationId: 98000001, allianceId: null }),
        );
      });
      const result = loadRecentKills(fetchFn, 10);
      await waiting;
      controller.abort();
      const answer = await result;
      expect(answer.kind).toBe("ok");
      if (answer.kind === "ok") {
        expect(answer.value.personalized).toBe(false);
        if (stalled === "contacts") expect(answer.value.kills[0]?.losses.friendlyCount).toBe(1);
      }
    } finally {
      timeout.mockRestore();
    }
  });

  it("refreshes the session and retries latest.json after a 403", async () => {
    let latestCalls = 0;
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : "";
      if (url === "/api/v1/sessions/current") return Promise.resolve(ok({ session: null }));
      if (url === "/killmails/v1/latest.json") {
        latestCalls += 1;
        return Promise.resolve(
          latestCalls === 1 ? new Response(null, { status: 403 }) : ok(latestBody()),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    const result = await loadRecentKills(fetchFn, 10);

    expect(latestCalls).toBe(2);
    expect(result.kind).toBe("ok");
  });

  it("returns unavailable with retryAt when coverage.blockedUntil is in the future", async () => {
    const blockedUntil = "2026-12-12T13:05:00.000Z";
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : "";
      if (url === "/api/v1/sessions/current") return Promise.resolve(ok({ session: null }));
      if (url === "/killmails/v1/latest.json") {
        return Promise.resolve(
          ok(
            latestBody({
              coverage: {
                since: "2026-12-12T11:00:00.000Z",
                collectingSince: "2026-12-12T11:00:00.000Z",
                updatedAt: generatedAt,
                caughtUp: true,
                blockedUntil,
                gaps: [],
              },
            }),
          ),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    expect(await loadRecentKills(fetchFn, 10)).toEqual({
      kind: "error",
      code: "unavailable",
      retryAt: blockedUntil,
    });
  });

  it("returns unavailable when latest.json is 404 (before collection started)", async () => {
    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : "";
      if (url === "/api/v1/sessions/current") return Promise.resolve(ok({ session: null }));
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    expect(await loadRecentKills(fetchFn, 10)).toEqual({
      kind: "error",
      code: "unavailable",
    });
  });
});
