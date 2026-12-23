import { describe, expect, it, vi } from "vitest";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { LazyJumpGraphLoader } from "./lazy-jump-graph.loader";

const graph = JumpGraph.build([], []);

describe("LazyJumpGraphLoader", () => {
  it("reads once, on the first use, also for calls at the same time", async () => {
    const read = vi.fn(() => Promise.resolve(graph));
    const loader = new LazyJumpGraphLoader(read);
    expect(read).not.toHaveBeenCalled();

    expect(await Promise.all([loader.load(), loader.load()])).toEqual([graph, graph]);
    expect(await loader.load()).toBe(graph);
    expect(read).toHaveBeenCalledOnce();
  });

  it("reads again after a failure", async () => {
    const read = vi.fn(() => Promise.resolve(graph)).mockRejectedValueOnce(new Error("down"));
    const loader = new LazyJumpGraphLoader(read);

    await expect(loader.load()).rejects.toThrow("down");
    expect(await loader.load()).toBe(graph);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
