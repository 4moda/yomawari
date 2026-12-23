import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { UniverseFile } from "@yomawari/shared/universe";
import { describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { UniverseFileClient } from "./universe-file.client";

const file: UniverseFile = {
  formatVersion: 2,
  sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
  universeMapBox: { width: 10000, height: 10000 },
  regions: [{ id: 10000002, name: "The Forge" }],
  constellations: [{ id: 20000020, name: "Kimotoro", regionId: 10000002 }],
  systems: [
    {
      id: 30000142,
      name: "Jita",
      regionId: 10000002,
      constellationId: 20000020,
      securityStatus: 0.945913,
      securityBand: "high",
      position: { x: 1, y: 2, z: 3 },
      position2D: { x: 4, y: 5 },
      universeMap: { x: 5000, y: 5000 },
    },
  ],
  stargates: [],
};

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

describe("UniverseFileClient", () => {
  it("fetches the static file and gives it when it has the right shape", async () => {
    const fetchFn = answering(200, file);

    expect(await new UniverseFileClient(fetchFn).load()).toEqual(file);
    expect(fetchFn).toHaveBeenCalledWith("/data/universe.json");
  });

  it("reads the file once for every caller, and again after a failure", async () => {
    const fetchFn = answering(200, file);
    fetchFn.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const client = new UniverseFileClient(fetchFn);
    await expect(client.load()).rejects.toThrow(/HTTP 503/);

    const [map, intel] = await Promise.all([client.load(), client.load()]);
    expect(intel).toBe(map);
    expect(await client.load()).toBe(map);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["another format version", { ...file, formatVersion: 1 }],
    ["a missing field", { ...file, systems: undefined }],
  ])("rejects a file with %s", async (_, body) => {
    await expect(new UniverseFileClient(answering(200, body)).load()).rejects.toThrow(ZodError);
  });

  it("accepts the committed data/universe.json", async () => {
    // import.meta.url is not a file URL under jsdom, so the folder comes from import.meta.dirname.
    const path = join(import.meta.dirname, "../../../../data/universe.json");
    const text = await readFile(path, "utf8");
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(text)));

    expect((await new UniverseFileClient(fetchFn).load()).systems.length).toBeGreaterThan(0);
  });

  it("rejects a failed status", async () => {
    await expect(new UniverseFileClient(answering(404, {})).load()).rejects.toThrow(/HTTP 404/);
  });
});
