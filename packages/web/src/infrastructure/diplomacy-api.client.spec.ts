import { describe, expect, it, vi } from "vitest";
import { DiplomacyApiClient } from "./diplomacy-api.client";

describe("DiplomacyApiClient", () => {
  it("resolves sovereignty from contacts and reads alliance names", async () => {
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
                entries: [{ targetKind: "alliance", targetId: 99000001, standing: -10 }],
              },
            ],
          }),
        );
      if (url.endsWith("/characters/200"))
        return Promise.resolve(Response.json({ corporationId: 98000002, allianceId: null }));
      if (url.includes("alliances?"))
        return Promise.resolve(
          Response.json({ alliances: [{ id: 99000001, name: "Alliance", ticker: "AL" }] }),
        );
      return Promise.resolve(
        Response.json({
          sovereignties: [
            { systemId: 30004759, allianceId: 99000001, corporationId: null, factionId: null },
          ],
        }),
      );
    });
    const client = new DiplomacyApiClient(fetchFn);
    expect(await client.sovereignty()).toEqual({
      kind: "ok",
      value: { systems: [{ systemId: 30004759, relation: "hostile" }], personalized: true },
    });
    expect(await client.holder(30004759)).toEqual({
      kind: "ok",
      value: { holder: { allianceId: 99000001, name: "Alliance", ticker: "AL" } },
    });
    expect(fetchFn).toHaveBeenCalledWith("/api/v1/alliances?id=99000001");
  });
  it("reports malformed sovereignty", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ wrong: [] })));
    expect(await new DiplomacyApiClient(fetchFn).holder(30004759)).toEqual({
      kind: "error",
      code: "unavailable",
    });
  });
});

const path = "/api/v1/sovereignties";
const alliance = "/api/v1/alliances?id=41";
function reference(input: RequestInfo | URL, control = "private, max-age=300") {
  const holders = [1, 2].map((systemId) => ({
    systemId,
    allianceId: 41,
    corporationId: null,
    factionId: null,
  }));
  return Response.json(
    input === path
      ? { sovereignties: holders }
      : { alliances: [{ id: 41, name: "Example", ticker: "EX" }] },
    { headers: { "Cache-Control": control } },
  );
}

describe("session-scoped sovereignty data", () => {
  it("shares in-flight reads across the map and two systems, then uses the verified local standing and cached names", async () => {
    const request = vi.fn<typeof fetch>((input) => Promise.resolve(reference(input)));
    const client = new DiplomacyApiClient(request, {
      current: () => ({
        characterId: 42,
        affiliation: { corporationId: 1, allianceId: 41 },
        lists: [],
        personalized: true,
      }),
    });
    const [map, first, second] = await Promise.all([
      client.sovereignty(),
      client.holder(1),
      client.holder(2),
    ]);
    expect(map).toMatchObject({ kind: "ok", value: { personalized: true } });
    expect(first).toMatchObject({ kind: "ok", value: { holder: { ticker: "EX" } } });
    expect(second).toEqual(first);
    expect(await client.holder(2)).toEqual(first);
    expect(request.mock.calls).toEqual([[path], [alliance]]);
  });

  it("uses only the remaining freshness of a disk-cached response and honors no-store", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn<typeof fetch>((input) => {
        const response = reference(input, input === path ? "private, max-age=300" : "no-store");
        response.headers.set("Date", new Date(Date.now() - 299_000).toUTCString());
        return Promise.resolve(response);
      });
      const client = new DiplomacyApiClient(request);
      await client.holder(1);
      await client.holder(2);
      vi.advanceTimersByTime(1000);
      await client.holder(1);
      expect(request.mock.calls).toEqual([[path], [alliance], [alliance], [path], [alliance]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards failed and malformed responses so the next request can retry", async () => {
    const request = vi
      .fn<typeof fetch>((input) => Promise.resolve(reference(input)))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(reference(path))
      .mockResolvedValueOnce(Response.json({ wrong: [] }));
    const client = new DiplomacyApiClient(request);
    expect((await client.holder(1)).kind).toBe("error");
    expect((await client.holder(1)).kind).toBe("error");
    expect((await client.holder(1)).kind).toBe("ok");
    expect(request.mock.calls).toEqual([[path], [path], [alliance], [alliance]]);
  });

  it("drops old session results and reloads both resources after each switch", async () => {
    const request = vi.fn<typeof fetch>((input) => Promise.resolve(reference(input)));
    const client = new DiplomacyApiClient(request);
    const old = client.holder(1);
    client.resetSession(Date.now() + 60_000);
    expect(await old).toEqual({ kind: "error", code: "unauthorized" });
    await client.holder(1);
    client.resetSession(Date.now() + 60_000);
    await client.holder(1);
    client.resetSession(0);
    expect(await client.holder(1)).toEqual({ kind: "error", code: "unauthorized" });
    expect(request.mock.calls).toEqual([[path], [path], [alliance], [path], [alliance]]);
  });
});
