import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { InvalidSolarSystemError } from "@yomawari/shared/domain/cartography/solar-system.entity";
import type { UniverseFile } from "@yomawari/shared/universe";
import { ZodError } from "zod";
import { UniverseFileRepository } from "./universe-file.repository";

const file: UniverseFile = {
  formatVersion: 2,
  sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
  universeMapBox: { width: 10000, height: 10000 },
  regions: [{ id: 10000002, name: "The Forge" }],
  constellations: [{ id: 20000020, name: "Kimotoro", regionId: 10000002 }],
  systems: [30000142, 30000144].map((id) => ({
    id,
    name: `S${String(id)}`,
    regionId: 10000002,
    constellationId: 20000020,
    securityStatus: 0.9,
    securityBand: "high" as const,
    position: { x: 1, y: 2, z: 3 },
    position2D: { x: 4, y: 5 },
    universeMap: { x: 5000, y: 5000 },
  })),
  stargates: [{ from: 30000142, to: 30000144 }],
};

let dir: string;
let path: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "yomawari-universe-"));
  path = join(dir, "data", "universe.json"); // the data folder does not exist yet
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("UniverseFileRepository", () => {
  it("writes indented JSON with a final newline and reads it back as a map", async () => {
    const repository = new UniverseFileRepository(path);

    await repository.save(file);
    const text = await readFile(path, "utf8");
    const { sdeVersion, graph } = await repository.load();

    expect(text).toBe(`${JSON.stringify(file, null, 2)}\n`);
    expect(sdeVersion).toEqual(file.sde);
    expect(graph.neighbors(toSystemId(30000142))).toEqual([30000144]);
  });

  it("gives the saved version, or null when there is no file", async () => {
    const repository = new UniverseFileRepository(path);

    expect(await repository.version()).toBeNull();
    await repository.save(file);
    expect(await repository.version()).toEqual(file.sde);
  });

  it("gives the version of a map that no longer loads, so a new import can replace it", async () => {
    const repository = new UniverseFileRepository(path);
    const systems = file.systems.map((s, i) => (i === 0 ? { ...s, securityStatus: 2 } : s));
    await repository.save({ ...file, systems });

    await expect(repository.load()).rejects.toThrow(InvalidSolarSystemError);
    expect(await repository.version()).toEqual(file.sde);
  });

  it.each([
    ["another format version", { ...file, formatVersion: 1 }],
    ["a missing field", { ...file, regions: undefined }],
  ])("does not load a file with %s", async (_, other) => {
    const repository = new UniverseFileRepository(path);
    await repository.save(other as unknown as UniverseFile);

    await expect(repository.load()).rejects.toThrow(ZodError);
    expect(await repository.version()).toEqual(file.sde);
  });

  it("loads the committed data/universe.json", async () => {
    const committed = new URL("../../../../../data/universe.json", import.meta.url);
    const repository = new UniverseFileRepository(fileURLToPath(committed));

    expect((await repository.load()).graph.neighbors(toSystemId(30000142)).length).toBeGreaterThan(
      0,
    );
  });

  it("does not give a version from a file without one", async () => {
    const repository = new UniverseFileRepository(path);
    await repository.save({ ...file, sde: undefined } as unknown as UniverseFile);

    await expect(repository.version()).rejects.toThrow(ZodError);
  });

  it("does not hide a broken file", async () => {
    const repository = new UniverseFileRepository(path);
    await repository.save(file);
    await writeFile(path, "{", "utf8");

    await expect(repository.version()).rejects.toThrow(SyntaxError);
  });
});
