import { describe, expect, it, vi } from "vitest";
import { loadShips } from "./ship-file.client";

describe("loadShips", () => {
  it("validates and converts the static dictionary", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          formatVersion: 1,
          sde: { buildNumber: 1, releaseDate: "date" },
          ships: [{ id: 1, groupId: 25, names: { en: "Ship", ja: "船" } }],
        }),
      ),
    );
    expect(await loadShips(fetchFn)).toEqual([
      { id: 1, groupId: 25, names: ["Ship", "船", undefined] },
    ]);
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/data/ships.json");
  });
  it("rejects invalid data", async () => {
    await expect(loadShips(vi.fn().mockResolvedValue(new Response("{}")))).rejects.toThrow();
  });
});
