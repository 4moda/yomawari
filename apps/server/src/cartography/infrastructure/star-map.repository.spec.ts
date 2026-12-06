import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { InvalidSolarSystemError } from "../domain/solar-system.entity";
import type { StarMapFile } from "./star-map.loader";
import { StarMapRepository } from "./star-map.repository";

const file: StarMapFile = {
  sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
  systems: [30000142, 30000144].map((id) => ({
    id,
    name: `S${String(id)}`,
    securityStatus: 0.9,
    regionId: 10000002,
    constellationId: 20000020,
    position: { x: 1, y: 2, z: 3 },
    position2D: { x: 4, y: 5 },
  })),
  stargates: [[30000142, 30000144]],
};

let dir: string;
let path: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "yomawari-star-map-"));
  path = join(dir, "data", "star-map.json"); // the data folder does not exist yet
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("StarMapRepository", () => {
  it("writes indented JSON with a final newline and reads it back as a map", async () => {
    const repository = new StarMapRepository(path);

    await repository.save(file);
    const text = await readFile(path, "utf8");
    const { sdeVersion, graph } = await repository.load();

    expect(text).toBe(`${JSON.stringify(file, null, 2)}\n`);
    expect(sdeVersion).toEqual(file.sde);
    expect(graph.neighbors(toSystemId(30000142))).toEqual([30000144]);
  });

  it("gives the saved version, or null when there is no file", async () => {
    const repository = new StarMapRepository(path);

    expect(await repository.version()).toBeNull();
    await repository.save(file);
    expect(await repository.version()).toEqual(file.sde);
  });

  it("gives the version of a map that no longer loads, so a new import can replace it", async () => {
    const repository = new StarMapRepository(path);
    const systems = file.systems.map((s, i) => (i === 0 ? { ...s, securityStatus: 2 } : s));
    await repository.save({ ...file, systems });

    await expect(repository.load()).rejects.toThrow(InvalidSolarSystemError);
    expect(await repository.version()).toEqual(file.sde);
  });

  it("does not hide a broken file", async () => {
    const repository = new StarMapRepository(path);
    await repository.save(file);
    await writeFile(path, "{", "utf8");

    await expect(repository.version()).rejects.toThrow(SyntaxError);
  });
});
