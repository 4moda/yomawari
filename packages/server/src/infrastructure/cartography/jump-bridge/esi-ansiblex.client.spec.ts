import { describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { EsiAnsiblexClient } from "./esi-ansiblex.client";

const character = toCharacterId(90000001);
const id = 1_050_000_000_123;
const structure = { type_id: 35841, solar_system_id: 30000142, name: "Jita » Perimeter" };

describe("EsiAnsiblexClient", () => {
  it("searches structure names and reads each distinct detail with the same scoped credentials", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ structure: [id, id, id + 1] }))
      .mockResolvedValueOnce(Response.json(structure))
      .mockResolvedValueOnce(Response.json({ ...structure, type_id: 47512 }));
    expect(await new EsiAnsiblexClient(fetch).find(character, "synthetic-token")).toEqual([
      { systemId: structure.solar_system_id, name: structure.name },
    ]);
    expect(fetch).toHaveBeenCalledTimes(3);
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
    for (const [, request] of fetch.mock.calls) {
      expect(new Headers(request?.headers).get("authorization")).toBe("Bearer synthetic-token");
      expect(request?.redirect).toBe("error");
      expect(request?.signal).toBeInstanceOf(AbortSignal);
    }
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
