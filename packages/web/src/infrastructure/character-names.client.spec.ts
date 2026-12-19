import { describe, expect, it, vi } from "vitest";
import { resolveCharacterNames } from "./character-names.client";

describe("resolveCharacterNames", () => {
  it("normalizes and deduplicates candidates and only accepts requested profiles", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          pilotProfiles: [
            { characterId: 42, name: "Test Pilot", corporationId: 98000001, allianceId: null },
            { characterId: 43, name: "Other" },
          ],
        }),
      ),
    );
    const result = await resolveCharacterNames(
      [" Test  Pilot ", "test pilot", "x".repeat(38)],
      fetchFn,
    );
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/v1/characters?name=test+pilot");
    expect([...result.keys()]).toEqual(["test pilot"]);
    expect(result.get("test pilot")).toMatchObject({ corporationId: 98000001, allianceId: null });
  });
  it("bounds requests and rejects malformed responses", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response("{}"));
    await expect(
      resolveCharacterNames(
        Array.from({ length: 60 }, (_, i) => `Pilot ${String(i)}`),
        fetchFn,
      ),
    ).rejects.toThrow();
    expect(
      new URLSearchParams(String(fetchFn.mock.calls[0]?.[0]).split("?")[1]).getAll("name"),
    ).toHaveLength(50);
  });
  it("keeps a verified empty result distinct from HTTP and network failures", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ pilotProfiles: [] }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new TypeError("network unavailable"));
    await expect(resolveCharacterNames(["Test Pilot"], fetchFn)).resolves.toEqual(new Map());
    await expect(resolveCharacterNames(["Test Pilot"], fetchFn)).rejects.toThrow("unavailable");
    await expect(resolveCharacterNames(["Test Pilot"], fetchFn)).rejects.toThrow("network");
  });
});
