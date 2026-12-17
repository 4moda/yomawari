import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ShipNameFileRepository } from "./ship-name-file.repository";
import type { ShipNameFile } from "./ship-name.loader";

const file: ShipNameFile = {
  formatVersion: 1,
  sde: { buildNumber: 3820848, releaseDate: "2026-12-11T11:07:25Z" },
  ships: [{ id: 587, groupId: 25, names: { en: "Rifter", ja: "リフター", zh: "裂谷级" } }],
};

describe("ShipNameFileRepository", () => {
  it("writes indented JSON with a final newline, making the folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-ships-"));
    const path = join(dir, "data", "ships.json");

    await new ShipNameFileRepository(path).save(file);

    expect(await readFile(path, "utf8")).toBe(`${JSON.stringify(file, null, 2)}\n`);
    await rm(dir, { recursive: true, force: true });
  });

  it("loads what it saved, and refuses another format", async () => {
    const dir = await mkdtemp(join(tmpdir(), "yomawari-ships-"));
    const path = join(dir, "ships.json");
    const repository = new ShipNameFileRepository(path);

    await repository.save(file);
    expect(await repository.load()).toEqual(file);

    await writeFile(path, JSON.stringify({ ...file, formatVersion: 2 }));
    await expect(repository.load()).rejects.toThrow();
    await rm(dir, { recursive: true, force: true });
  });
});
