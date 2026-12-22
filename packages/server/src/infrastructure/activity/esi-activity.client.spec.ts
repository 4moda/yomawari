import { afterEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { Container } from "../../di/container";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { ACTIVITY_SOURCE_TOKEN } from "../../application/activity/activity-source.port";
import { createSystemActivity } from "@yomawari/shared/domain/activity/system-activity.value";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";
import { ESI_ACTIVITY_BASE_URL, EsiActivityClient, EsiActivityError } from "./esi-activity.client";

const BASE_TIME = new Date("2026-12-08T12:00:00Z");

function jsonResponse(
  body: unknown,
  options: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: options.status ?? 200,
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
  });
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiActivityClient", () => {
  it("fetches system_jumps and system_kills in parallel, merges by systemId, and caches until the earliest Expires", async () => {
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
    let now = new Date(BASE_TIME);
    const jumpsExpires = new Date(BASE_TIME.getTime() + 10 * 60 * 1000).toUTCString();
    const killsExpires = new Date(BASE_TIME.getTime() + 5 * 60 * 1000).toUTCString();
    let round = 0;

    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = urlOf(input);
      if (url === `${ESI_ACTIVITY_BASE_URL}/universe/system_jumps/`) {
        return Promise.resolve(
          jsonResponse(
            round === 0
              ? [
                  { system_id: 30004759, ship_jumps: 120 },
                  { system_id: 30000142, ship_jumps: 900 },
                ]
              : [{ system_id: 30000142, ship_jumps: 950 }],
            { headers: { Expires: jumpsExpires } },
          ),
        );
      }
      if (url === `${ESI_ACTIVITY_BASE_URL}/universe/system_kills/`) {
        return Promise.resolve(
          jsonResponse(
            round === 0
              ? [
                  { system_id: 30004759, ship_kills: 3, pod_kills: 1, npc_kills: 40 },
                  { system_id: 30000145, ship_kills: 0, pod_kills: 0, npc_kills: 12 },
                ]
              : [],
            { headers: { Expires: killsExpires } },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    const client = new EsiActivityClient(fetchFn, () => now);
    const first = await client.fetchSystemActivity();

    expect(first).toEqual([
      createSystemActivity({
        systemId: toSystemId(30000142),
        shipJumps: 900,
        shipKills: 0,
        podKills: 0,
        npcKills: 0,
        observedAt: BASE_TIME,
      }),
      createSystemActivity({
        systemId: toSystemId(30000145),
        shipJumps: 0,
        shipKills: 0,
        podKills: 0,
        npcKills: 12,
        observedAt: BASE_TIME,
      }),
      createSystemActivity({
        systemId: toSystemId(30004759),
        shipJumps: 120,
        shipKills: 3,
        podKills: 1,
        npcKills: 40,
        observedAt: BASE_TIME,
      }),
    ]);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(timeoutSpy).toHaveBeenCalledTimes(2);
    expect(timeoutSpy).toHaveBeenNthCalledWith(1, ESI_TIMEOUT_MS);
    expect(timeoutSpy).toHaveBeenNthCalledWith(2, ESI_TIMEOUT_MS);
    for (const [, init] of fetchFn.mock.calls) {
      expect(init?.method).toBe("GET");
      expect(init?.signal).toBe(timeoutController.signal);
      const headers = new Headers(init?.headers);
      expect(headers.get("User-Agent")).toBe(ESI_USER_AGENT);
      expect(headers.get("Accept")).toBe("application/json");
      expect(headers.has("authorization")).toBe(false);
    }

    // Just before earliest Expires (5 min) -> cached.
    now = new Date(BASE_TIME.getTime() + 5 * 60 * 1000 - 1);
    expect(await client.fetchSystemActivity()).toBe(first);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // At 5 min -> refetched.
    round = 1;
    now = new Date(BASE_TIME.getTime() + 5 * 60 * 1000);
    const second = await client.fetchSystemActivity();
    expect(second).toHaveLength(1);
    expect(second[0]?.shipJumps).toBe(950);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it("falls back to a 15-minute cache when Expires is absent and deduplicates in-flight requests", async () => {
    let now = new Date(BASE_TIME);
    let resolveJumps!: (res: Response) => void;
    let resolveKills!: (res: Response) => void;

    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = urlOf(input);
      if (url.endsWith("/system_jumps/")) {
        return new Promise<Response>((resolve) => {
          resolveJumps = resolve;
        });
      }
      if (url.endsWith("/system_kills/")) {
        return new Promise<Response>((resolve) => {
          resolveKills = resolve;
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    const client = new EsiActivityClient(fetchFn, () => now);
    const p1 = client.fetchSystemActivity();
    const p2 = client.fetchSystemActivity();

    resolveJumps(jsonResponse([{ system_id: 30000142, ship_jumps: 10 }]));
    resolveKills(jsonResponse([]));

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // Cached until 15 min.
    now = new Date(BASE_TIME.getTime() + 15 * 60 * 1000 - 1);
    expect(await client.fetchSystemActivity()).toBe(r1);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // After 15 min -> refetches.
    fetchFn.mockImplementation(() => Promise.resolve(jsonResponse([])));
    now = new Date(BASE_TIME.getTime() + 15 * 60 * 1000);
    expect(await client.fetchSystemActivity()).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it("does not cache responses with a past Expires header", async () => {
    const past = new Date(BASE_TIME.getTime() - 1000).toUTCString();
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse([], { headers: { Expires: past } })),
    );
    const client = new EsiActivityClient(fetchFn, () => BASE_TIME);

    await client.fetchSystemActivity();
    await client.fetchSystemActivity();
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it("rejects on HTTP error or invalid JSON shape without caching the failure", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "Service unavailable" }, { status: 503 }))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([{ system_id: "bad", ship_jumps: 1 }]))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([{ system_id: 30000142, ship_jumps: 5 }]))
      .mockResolvedValueOnce(jsonResponse([]));
    const client = new EsiActivityClient(fetchFn, () => BASE_TIME);

    await expect(client.fetchSystemActivity()).rejects.toThrow(
      new EsiActivityError(
        `ESI answered 503 (Service unavailable) at ${ESI_ACTIVITY_BASE_URL}/universe/system_jumps/`,
        503,
      ),
    );
    await expect(client.fetchSystemActivity()).rejects.toThrow(ZodError);
    expect(await client.fetchSystemActivity()).toHaveLength(1);
  });

  it("resolves through the DI container", () => {
    const container = new Container();
    container.register(ACTIVITY_SOURCE_TOKEN, { useClass: EsiActivityClient });
    expect(container.resolve(ACTIVITY_SOURCE_TOKEN)).toBeInstanceOf(EsiActivityClient);
  });
});
