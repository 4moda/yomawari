import { describe, expect, it, vi } from "vitest";
import { PublishStaticDataUseCase, type StaticDataFile } from "./publish-static-data.usecase";
import type { StaticDataName, StaticDataStore } from "./static-data-store.port";

function items(length: number) {
  return { items: Array.from({ length }, (_, i) => i) };
}
function file(length: number, name: StaticDataName = "universe.json"): StaticDataFile {
  return {
    name,
    content: items(length),
    count: (json) => ({ items: (json as { items: unknown[] }).items.length }),
  };
}
const textOf = (content: object) => `${JSON.stringify(content, null, 2)}\n`;

function setup(current: string | null) {
  const write = vi.fn<StaticDataStore["write"]>(() => Promise.resolve());
  const store = { current: () => Promise.resolve(current), write };
  return { write, publish: new PublishStaticDataUseCase(store) };
}

describe("PublishStaticDataUseCase", () => {
  it("writes a new and a changed file, and skips an unchanged one", async () => {
    for (const current of [null, textOf(items(19))]) {
      const { publish, write } = setup(current);
      expect(await publish.execute([file(20)])).toEqual(["universe.json"]);
      expect(write).toHaveBeenCalledWith("universe.json", textOf(items(20)));
    }
    const { publish, write } = setup(textOf(items(20)));
    expect(await publish.execute([file(20)])).toEqual([]);
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses a file that lost a tenth of its items, unless it may shrink", async () => {
    const { publish, write } = setup(textOf(items(20)));
    await expect(publish.execute([file(18)])).rejects.toThrow("(20 to 18)");
    expect(write).not.toHaveBeenCalled();
    expect(await publish.execute([file(19)])).toHaveLength(1);
    expect(await publish.execute([{ ...file(1), mayShrink: true }])).toHaveLength(1);
  });

  it("refuses an empty file even when it may shrink", async () => {
    const { publish } = setup(null);
    await expect(publish.execute([{ ...file(0), mayShrink: true }])).rejects.toThrow("empty");
  });

  it.each(["not JSON", "{}"])("replaces an unreadable published file (%s)", async (current) => {
    expect(await setup(current).publish.execute([file(1)])).toEqual(["universe.json"]);
  });

  it("writes nothing when a later file is bad", async () => {
    const { publish, write } = setup(null);
    await expect(publish.execute([file(20), file(0, "ships.json")])).rejects.toThrow("ships.json");
    expect(write).not.toHaveBeenCalled();
  });

  it("writes nothing when the published file cannot be read", async () => {
    const write = vi.fn<StaticDataStore["write"]>();
    const current = () => Promise.reject(new Error("timeout"));
    const publish = new PublishStaticDataUseCase({ current, write });
    await expect(publish.execute([file(20)])).rejects.toThrow("timeout");
    expect(write).not.toHaveBeenCalled();
  });
});
