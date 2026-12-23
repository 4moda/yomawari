import { expect, it, vi } from "vitest";
import { CachedSovereigntyClient } from "./cached-sovereignty.client";

it("reads again after five minutes, and at once after a failure", async () => {
  let now = 0;
  const read = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
  const client = new CachedSovereigntyClient(read, () => now);
  await expect(client.fetchSovereigntyMap()).rejects.toThrow("down");
  await client.fetchSovereigntyMap();
  now = 5 * 60_000 - 1;
  await client.fetchSovereigntyMap();
  expect(read).toHaveBeenCalledTimes(2);
  now += 1;
  await client.fetchSovereigntyMap();
  expect(read).toHaveBeenCalledTimes(3);
});
