import { expect, it, vi } from "vitest";
import { collectFeed, type FeedDependencies } from "./feed-collector.client";

it("does not even load a checkpoint when the invocation cannot finish a publication", async () => {
  const load = vi.fn();
  const deps = { checkpoints: { load } } as unknown as FeedDependencies;
  await expect(
    collectFeed(deps, {
      invokedFunctionArn: "unused",
      getRemainingTimeInMillis: () => 11_999,
    }),
  ).resolves.toEqual({ status: "pending" });
  expect(load).not.toHaveBeenCalled();
});
