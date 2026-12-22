import { describe, expect, it, vi } from "vitest";
import { ThreatApiClient } from "./threat-api.client";
import type { IntelApi } from "../application/intel-api.port";
import { assembleRecentKillsDto } from "../application/recent-kill-assembly.usecase";
import { UniverseFileClient } from "./universe-file.client";
import type { UniverseFile } from "@yomawari/shared/universe";

const participant = (characterId: number) => ({
  characterId,
  corporationId: 100,
  allianceId: null,
  shipTypeId: 42,
  shipGroupId: 541,
});
const latest = {
  v: 1,
  generatedAt: "2026-12-09T10:00:00.000Z",
  names: {},
  tickers: {},
  coverage: {
    since: "2026-12-09T08:00:00.000Z",
    collectingSince: "2026-12-09T08:00:00.000Z",
    caughtUp: true,
    gaps: [],
  },
  killmails: [
    {
      id: 1,
      sequence: 1,
      systemId: 300,
      occurredAt: "2026-12-09T09:30:00.000Z",
      totalValue: 1,
      victim: participant(4),
      attackers: [participant(1), participant(2), participant(3)],
    },
  ],
};

const unavailableIntel: IntelApi = {
  reports: () => Promise.resolve({ kind: "error", code: "unavailable" }),
};

describe("ThreatApiClient", () => {
  it.each(["profile", "contacts"])("finishes with degraded data when %s hangs", async (hanging) => {
    vi.spyOn(UniverseFileClient.prototype, "load").mockResolvedValue({
      systems: [],
    } as unknown as UniverseFile);
    const controller = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const fetchFn = vi.fn<typeof fetch>((url, init) => {
      const path = typeof url === "string" ? url : "";
      if (path.includes("sessions/current"))
        return Promise.resolve(Response.json({ session: { characterId: 9999 } }));
      if (path.includes("latest.json")) return Promise.resolve(Response.json(latest));
      const isContact = path.endsWith("contact-lists");
      if (isContact === (hanging === "contacts")) {
        return new Promise((_resolve, reject) => {
          if (init?.signal?.aborted) reject(new Error("aborted"));
          else
            init?.signal?.addEventListener("abort", () => {
              reject(new Error("aborted"));
            });
        });
      }
      return Promise.resolve(
        Response.json(
          isContact ? { contactLists: [] } : { corporationId: 98000001, allianceId: null },
        ),
      );
    });
    const result = new ThreatApiClient(unavailableIntel, fetchFn).gangs(9999);
    await vi.waitFor(() => {
      expect(
        fetchFn.mock.calls.some(
          ([url]) =>
            typeof url === "string" &&
            url.includes(hanging === "contacts" ? "contact-lists" : "/9999"),
        ),
      ).toBe(true);
    });
    controller.abort();
    expect((await result).kind).toBe("ok");
    vi.restoreAllMocks();
  });
  it("detects a gang from published kills in the browser", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T10:00:00.000Z"));
    vi.spyOn(UniverseFileClient.prototype, "load").mockResolvedValue({
      systems: [{ id: 300, name: "Example" }],
    } as unknown as UniverseFile);
    const fetchFn = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        Response.json(
          typeof url === "string" && url.includes("sessions/current") ? { session: null } : latest,
        ),
      ),
    );
    const result = await new ThreatApiClient(unavailableIntel, fetchFn).gangs();
    expect(result.kind).toBe("ok");
    if (result.kind === "ok")
      expect(result.value.gangs).toMatchObject([
        { memberIds: [1, 2, 3], lastSystemName: "Example", capabilities: ["interdictor"] },
      ]);
    expect(
      fetchFn.mock.calls.some(
        ([url]) => typeof url === "string" && url.includes("/api/threats/gangs"),
      ),
    ).toBe(false);
    vi.useRealTimers();
  });
  it("uses personalized intel and excludes friends from gangs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T10:00:00.000Z"));
    vi.spyOn(UniverseFileClient.prototype, "load").mockResolvedValue({
      systems: [{ id: 300, name: "Example" }],
    } as unknown as UniverseFile);
    const pilot = (characterId: number, corporationId: number) => ({
      characterId,
      name: `Pilot ${String(characterId)}`,
      corporationId,
      corporationName: null,
      allianceId: null,
      allianceName: null,
      ticker: null,
      friendly: corporationId === 98000001,
    });
    const reports = vi.fn<IntelApi["reports"]>().mockResolvedValue({
      kind: "ok",
      value: {
        observedAt: "2026-12-09T10:00:00.000Z",
        personalized: true,
        reports: [
          {
            systemId: 300,
            gateSystemId: null,
            reportedAt: "2026-12-09T09:50:00.000Z",
            status: "sighting",
            pilots: [pilot(1, 100), pilot(2, 100), pilot(3, 100), pilot(4, 98000001)],
            ships: [],
            count: null,
            notes: [],
          },
        ],
      },
    });
    const fetchFn = vi.fn<typeof fetch>((url) => {
      const path = typeof url === "string" ? url : "";
      if (path.includes("sessions/current"))
        return Promise.resolve(Response.json({ session: { characterId: 9999 } }));
      if (path.endsWith("contact-lists"))
        return Promise.resolve(Response.json({ contactLists: [] }));
      if (path.endsWith("/9999"))
        return Promise.resolve(Response.json({ corporationId: 98000001, allianceId: null }));
      return Promise.resolve(Response.json(latest));
    });
    const result = await new ThreatApiClient({ reports }, fetchFn).gangs(9999);
    expect(reports).toHaveBeenCalledWith(30, 9999);
    expect(result.kind).toBe("ok");
    if (result.kind === "ok")
      expect(result.value.gangs).toMatchObject([{ memberIds: [1, 2, 3], lastSource: "intel" }]);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it("reports unavailable when the published file cannot be read", async () => {
    vi.spyOn(UniverseFileClient.prototype, "load").mockResolvedValue({
      systems: [],
    } as unknown as UniverseFile);
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 503 })));
    expect(await new ThreatApiClient(unavailableIntel, fetchFn).gangs()).toEqual({
      kind: "error",
      code: "unavailable",
    });
    vi.restoreAllMocks();
  });
  it("matches map version selection when cursor and sequence disagree for the same kill id", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T10:00:00.000Z"));
    vi.spyOn(UniverseFileClient.prototype, "load").mockResolvedValue({
      systems: [{ id: 300, name: "Example" }],
    } as unknown as UniverseFile);
    const killmails = [
      {
        id: 1,
        sequence: 50_000,
        cursor: 100,
        systemId: 300,
        occurredAt: "2026-12-09T09:30:00.000Z",
        totalValue: 1,
        victim: participant(4),
        attackers: [participant(1), participant(2), participant(3)],
      },
      {
        id: 1,
        sequence: 10,
        cursor: 101,
        systemId: 300,
        occurredAt: "2026-12-09T09:30:00.000Z",
        totalValue: 2,
        victim: participant(4),
        attackers: [participant(11), participant(12), participant(13)],
      },
    ];
    const mapResult = assembleRecentKillsDto(
      killmails,
      {},
      {},
      new Date("2026-12-09T09:00:00.000Z"),
      {
        characterId: null,
        relationOf: () => "neutral",
        bandOf: () => "neutral",
      },
    );
    const fetchFn = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        Response.json(
          typeof url === "string" && url.includes("sessions/current")
            ? { session: null }
            : { ...latest, killmails },
        ),
      ),
    );
    const result = await new ThreatApiClient(unavailableIntel, fetchFn).gangs();
    expect(mapResult.records[0]?.attackerIdentity).toBe("11,12,13");
    expect(result.kind).toBe("ok");
    if (result.kind === "ok")
      expect(result.value.gangs).toMatchObject([{ memberIds: [11, 12, 13] }]);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it("renews the session once and retries latest.json after a 403 response", async () => {
    vi.spyOn(UniverseFileClient.prototype, "load").mockResolvedValue({
      systems: [{ id: 300, name: "Example" }],
    } as unknown as UniverseFile);
    let latestCalls = 0;
    const fetchFn = vi.fn<typeof fetch>((url) => {
      const path = typeof url === "string" ? url : "";
      if (path.includes("sessions/current"))
        return Promise.resolve(Response.json({ session: null }));
      latestCalls += 1;
      if (latestCalls === 1) return Promise.resolve(new Response(null, { status: 403 }));
      return Promise.resolve(Response.json(latest));
    });
    const result = await new ThreatApiClient(unavailableIntel, fetchFn).gangs();
    expect(latestCalls).toBe(2);
    expect(result.kind).toBe("ok");
    vi.restoreAllMocks();
  });
  it("returns unavailable when coverage is blocked until a future time", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T10:00:00.000Z"));
    vi.spyOn(UniverseFileClient.prototype, "load").mockResolvedValue({
      systems: [],
    } as unknown as UniverseFile);
    const fetchFn = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        Response.json(
          typeof url === "string" && url.includes("sessions/current")
            ? { session: null }
            : {
                ...latest,
                coverage: { ...latest.coverage, blockedUntil: "2026-12-09T10:05:00.000Z" },
              },
        ),
      ),
    );
    expect(await new ThreatApiClient(unavailableIntel, fetchFn).gangs()).toEqual({
      kind: "error",
      code: "unavailable",
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it("returns unauthorized when the active session belongs to a different character", async () => {
    vi.spyOn(UniverseFileClient.prototype, "load").mockResolvedValue({
      systems: [],
    } as unknown as UniverseFile);
    const fetchFn = vi.fn<typeof fetch>((url) => {
      const path = typeof url === "string" ? url : "";
      if (path.includes("sessions/current"))
        return Promise.resolve(Response.json({ session: { characterId: 1234 } }));
      if (path.includes("latest.json")) return Promise.resolve(Response.json(latest));
      return Promise.resolve(Response.json({ corporationId: 98000001, allianceId: null }));
    });
    expect(await new ThreatApiClient(unavailableIntel, fetchFn).gangs(9999)).toEqual({
      kind: "error",
      code: "unauthorized",
    });
    vi.restoreAllMocks();
  });
});
