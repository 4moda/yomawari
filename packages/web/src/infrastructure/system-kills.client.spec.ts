import { describe, expect, it, vi } from "vitest";
import { createLiveSystemKillsReader, loadSystemKills } from "./system-kills.client";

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
  it("shares a single renewal when both files are forbidden", async () => {
    const fetchFn = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        url === "/api/v1/sessions/current"
          ? Response.json({ session: null })
          : new Response(null, { status: 403 }),
      ),
    );
    await loadSystemKills(fetchFn, 1);
    expect(fetchFn.mock.calls.filter(([url]) => url === "/api/v1/sessions/current")).toHaveLength(
      2,
    );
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
      value: { personalized: true, kills: [{ totalValue: 5, victim: { standing: "terrible" } }] },
    });
  });
});

describe("shared live system kills", () => {
  const at = "2026-12-09T09:00:00.000Z";
  const viewer = {
    characterId: 100,
    affiliation: { corporationId: null, allianceId: null },
    lists: [],
    personalized: true,
  };
  const victim = {
    characterId: 100,
    corporationId: null,
    allianceId: null,
    shipTypeId: 587,
    shipGroupId: 1,
  };
  const kill = (id: number, systemId = 1) => ({
    id,
    sequence: id,
    systemId,
    occurredAt: new Date(Date.parse(at) + id * 1000).toISOString(),
    totalValue: id,
    victim: { ...victim, characterId: 100 + id },
    attackers: [],
  });
  const snapshot = (killmails: ReturnType<typeof kill>[] = []) => ({
    v: 1 as const,
    names: {},
    tickers: {},
    killmails,
    generatedAt: at,
    coverage: { since: at, collectingSince: at, caughtUp: true, gaps: [] },
  });

  it("ignores unrelated catalogs and reuses selected rows on irrelevant publications", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 404 })));
    const project = createLiveSystemKillsReader(fetchFn, { characterId: 100, createdAt: at });
    const catalogs = new Proxy(
      { "101": "Pilot" },
      {
        ownKeys() {
          throw new Error("must not enumerate the global catalog");
        },
      },
    );
    const live = { ...snapshot([kill(1)]), names: catalogs, tickers: catalogs };
    const first = await project(live, viewer)(1);
    const next = await project({ ...live, killmails: [kill(1), kill(2, 2)] }, viewer)(1);
    expect(first.kind).toBe("ok");
    expect(next.kind).toBe("ok");
    if (first.kind !== "ok" || next.kind !== "ok") throw new Error("missing result");
    expect(next.value).toBe(first.value);
    const advanced = await project({ ...live, generatedAt: "2026-12-09T10:00:00.000Z" }, viewer)(1);
    if (advanced.kind !== "ok") throw new Error("missing result");
    expect(advanced.value.kills).toBe(first.value.kills);
    expect(advanced.value.observedAt).toBe("2026-12-09T10:00:00.000Z");
    const changed = await project({ ...live, names: { "101": "Renamed" } }, viewer)(1);
    if (changed.kind !== "ok") throw new Error("missing result");
    expect(changed.value.kills).not.toBe(first.value.kills);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("reads one history, merges selected events locally and retains 15 rows after snapshot expiry", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ ...snapshot([kill(1)]), systemId: 1 })),
    );
    const project = createLiveSystemKillsReader(fetchFn, { characterId: 100, createdAt: at });
    await project(snapshot(), viewer)(1);
    await project(snapshot([kill(2, 2)]), viewer)(1); // irrelevant system
    const live = snapshot(Array.from({ length: 20 }, (_, i) => kill(i + 2)));
    const result = await project(live, viewer)(1);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("missing projection");
    expect(result.value.kills).toHaveLength(15);
    expect(result.value.kills[0]?.killmailId).toBe(21);
    expect(result.value.observedAt).toBe(at); // never wall-clock-adjust the dock's UTC times
    const expired = await project(snapshot(), viewer)(1);
    expect(expired).toEqual(result);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/killmails/v1/systems/1/history.json");
    expect(fetchFn.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps publication ordering, ship/pod merge and current standing without another history", async () => {
    const ship = { ...kill(1), victim };
    const pod = { ...kill(2), victim: { ...victim, shipTypeId: 670, shipGroupId: 29 } };
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ ...snapshot([ship]), systemId: 1 })),
    );
    const project = createLiveSystemKillsReader(fetchFn, { characterId: 100, createdAt: at });
    const result = await project(snapshot([pod]), viewer)(1);
    expect(result).toMatchObject({
      kind: "ok",
      value: {
        kills: [{ killmailId: 1, victim: { standing: "friendly" }, pod: { killmailId: 2 } }],
      },
    });
    await project(snapshot([{ ...ship, sequence: 20, totalValue: 500 }, pod]), viewer)(1);
    const older = await project(snapshot([ship]), { ...viewer, characterId: 200 })(1);
    expect(older).toMatchObject({
      kind: "ok",
      value: {
        kills: [{ totalValue: 500, victim: { standing: "neutral" }, pod: { killmailId: 2 } }],
      },
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("switches history, retries failure and never replaces the new selection with a late old response", async () => {
    let resolve!: (response: Response) => void;
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ...snapshot([kill(2, 2)]), systemId: 2 }));
    const project = createLiveSystemKillsReader(fetchFn, { characterId: 100, createdAt: at });
    const old = project(snapshot(), viewer)(1);
    expect(await project(snapshot(), viewer)(2)).toEqual({ kind: "error", code: "unavailable" });
    expect(await project(snapshot(), viewer)(2)).toEqual({ kind: "error", code: "unavailable" });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await project(snapshot(), viewer)(2, true);
    resolve(Response.json({ ...snapshot([kill(1)]), systemId: 1 }));
    await old;
    expect(await project(snapshot(), viewer)(2)).toMatchObject({
      kind: "ok",
      value: { systemId: 2, kills: [{ killmailId: 2 }] },
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
  it("does not reuse the old viewer after a cookie renewal changes the session", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(
        Response.json({ session: { characterId: 100, createdAt: "2026-12-09T10:00:00.000Z" } }),
      );
    const project = createLiveSystemKillsReader(fetchFn, { characterId: 100, createdAt: at });
    expect(await project(snapshot(), viewer)(1)).toEqual({ kind: "error", code: "unavailable" });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
  it("reloads history when the dock is reopened after missing live events while closed", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...snapshot([kill(1)]), systemId: 1 }))
      .mockResolvedValueOnce(Response.json({ ...snapshot([kill(2)]), systemId: 1 }));
    const project = createLiveSystemKillsReader(fetchFn, { characterId: 100, createdAt: at });
    await project(snapshot(), viewer)(1, true);
    expect(await project(snapshot(), viewer)(1, true)).toMatchObject({
      kind: "ok",
      value: { kills: [{ killmailId: 2 }] },
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
