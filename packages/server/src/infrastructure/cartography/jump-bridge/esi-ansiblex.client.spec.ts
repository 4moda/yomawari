import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ESI_USER_AGENT } from "../../esi/esi-defaults.client";
import { ESI_ANSIBLEX_TIMEOUT_MS, EsiAnsiblexClient } from "./esi-ansiblex.client";

const character = toCharacterId(90000001);
const id = 1_050_000_000_123;
const structure = { type_id: 35841, solar_system_id: 30000142, name: "Jita » Perimeter" };

const pilot = { corporation_id: 7, alliance_id: 42 };
const origin = { system_id: structure.solar_system_id, alliance_id: 42 };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiAnsiblexClient", () => {
  it("searches structure names and reads each distinct detail with the same scoped credentials", async () => {
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ structure: [id, id, id + 1] }))
      .mockResolvedValueOnce(Response.json(structure))
      .mockResolvedValueOnce(Response.json({ ...structure, type_id: 47512 }))
      .mockResolvedValueOnce(Response.json(pilot))
      .mockResolvedValueOnce(Response.json([origin]));
    expect(await new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).toEqual([
      { systemId: structure.solar_system_id, name: structure.name },
    ]);
    expect(fetch).toHaveBeenCalledTimes(5);
    const [search, detail, other] = fetch.mock.calls;
    const path = search?.[0];
    if (typeof path !== "string") throw new Error("Expected a search URL string");
    const url = new URL(path);
    expect(url.origin).toBe("https://esi.evetech.net");
    expect(url.pathname).toBe("/characters/90000001/search");
    expect(url.searchParams.get("search")).toBe(" » ");
    expect(url.searchParams.get("categories")).toBe("structure");
    expect(detail?.[0]).toBe(`https://esi.evetech.net/universe/structures/${String(id)}`);
    expect(other?.[0]).toBe(`https://esi.evetech.net/universe/structures/${String(id + 1)}`);
    expect(fetch.mock.calls.slice(3).map(([url]) => url)).toEqual([
      "https://esi.evetech.net/characters/90000001",
      "https://esi.evetech.net/sovereignty/map",
    ]);
    expect(timeoutSpy).toHaveBeenCalledExactlyOnceWith(ESI_ANSIBLEX_TIMEOUT_MS);
    for (const [, request] of fetch.mock.calls.slice(3)) {
      const headers = new Headers(request?.headers);
      expect(headers.has("authorization")).toBe(false);
      expect(headers.get("user-agent")).toBe(ESI_USER_AGENT);
      expect(request?.signal).toBe(timeoutController.signal);
    }
    for (const [, request] of fetch.mock.calls.slice(0, 3)) {
      const headers = new Headers(request?.headers);
      expect(headers.get("authorization")).toBe("Bearer synthetic-token");
      expect(headers.get("user-agent")).toBe(ESI_USER_AGENT);
      expect(request?.redirect).toBe("error");
      expect(request?.signal).toBe(timeoutController.signal);
    }
  });

  it("maps a shared timeout abort to the generic unavailable error", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));

    await expect(new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).rejects.toThrow(
      /^Ansiblex data unavailable$/,
    );
  });

  it("filters each departure before merging a pair, even when both ends are visible", async () => {
    const reverse = { ...structure, solar_system_id: 30000144, name: "Perimeter » Jita" };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ structure: [id, id + 1] }))
      .mockResolvedValueOnce(Response.json(structure))
      .mockResolvedValueOnce(Response.json(reverse))
      .mockResolvedValueOnce(Response.json(pilot))
      .mockResolvedValueOnce(
        Response.json([origin, { system_id: reverse.solar_system_id, alliance_id: 43 }]),
      );
    expect(await new EsiAnsiblexClient(fetch).find(character, "token")).toEqual([
      { systemId: origin.system_id, name: structure.name },
    ]);
  });

  function candidate() {
    return vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ structure: [id] }))
      .mockResolvedValueOnce(Response.json(structure));
  }

  it("imports nothing for an unaffiliated pilot", async () => {
    const fetch = candidate().mockResolvedValueOnce(Response.json({ corporation_id: 7 }));
    expect(await new EsiAnsiblexClient(fetch).find(character, "token")).toEqual([]);
  });

  it.each([null, 43])("excludes a departure held by %s", async (alliance_id) => {
    const fetch = candidate()
      .mockResolvedValueOnce(Response.json(pilot))
      .mockResolvedValueOnce(Response.json([{ ...origin, alliance_id }]));
    expect(await new EsiAnsiblexClient(fetch).find(character, "token")).toEqual([]);
  });

  it.each([
    [{}, [origin]],
    [pilot, []],
    [pilot, [origin, origin]],
    [pilot, [{ ...origin, alliance_id: 0 }]],
  ] as const)("rejects unverified affiliation or sovereignty %j %j", async (info, map) => {
    const fetch = candidate()
      .mockResolvedValueOnce(Response.json(info))
      .mockResolvedValueOnce(Response.json(map));
    await expect(new EsiAnsiblexClient(fetch).find(character, "token")).rejects.toThrow(
      "Ansiblex data unavailable",
    );
  });

  it("does not return a partial result or expose a failed lookup body", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ structure: [id, id + 1] }))
      .mockResolvedValueOnce(Response.json(structure))
      .mockResolvedValueOnce(Response.json({ error: "not safe to expose" }, { status: 403 }));
    await expect(new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).rejects.toThrow(
      /^Ansiblex data unavailable$/,
    );
  });

  it("rejects details without a verified type", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ structure: [id] }))
      .mockResolvedValueOnce(Response.json({ ...structure, type_id: undefined }));
    await expect(new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).rejects.toThrow(
      /^Ansiblex data unavailable$/,
    );
  });

  it.each([{ structure: [] }, {}])(
    "accepts a successful empty structure search %j",
    async (body) => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(body));
      await expect(
        new EsiAnsiblexClient(fetch).find(character, "synthetic-token"),
      ).resolves.toEqual([]);
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it("accepts zero when all candidates are verified non-Ansiblex structures", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ structure: [id] }))
      .mockResolvedValueOnce(Response.json({ ...structure, type_id: 47512, structure_id: id }));
    await expect(new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).resolves.toEqual(
      [],
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    { error: "not safe to expose" },
    { character: [] },
    { structure: [], error: "not safe to expose" },
    { structure: null },
    { structure: [0] },
  ])("refuses a malformed search response rather than clearing saved data", async (body) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(body));
    await expect(new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).rejects.toThrow(
      /^Ansiblex data unavailable$/,
    );
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rejects a partial HTTP response, even if its body looks like a clean zero", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ structure: [] }, { status: 206 }));
    await expect(new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).rejects.toThrow(
      /^Ansiblex data unavailable$/,
    );
  });

  it.each([
    { type_id: 47512 },
    { ...structure, type_id: 47512, solar_system_id: 0 },
    { ...structure, type_id: 47512, name: "   " },
    { ...structure, type_id: 47512, error: "not safe to expose" },
    { ...structure, structure_id: id + 1 },
  ])(
    "rejects malformed or mismatched candidate details, not just malformed Ansiblex",
    async (body) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json({ structure: [id] }))
        .mockResolvedValueOnce(Response.json(body));
      await expect(new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).rejects.toThrow(
        /^Ansiblex data unavailable$/,
      );
    },
  );
});
