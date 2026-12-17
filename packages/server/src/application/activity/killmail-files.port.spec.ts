import { expect, it } from "vitest";
import { HISTORY_CACHE_SECONDS, HISTORY_INTERVAL_MS } from "./killmail-files.port";

it("keeps the browser and edge cache lifetimes plus one feed cycle within the latest window", () => {
  expect((2 * HISTORY_CACHE_SECONDS + 60) * 1000).toBeLessThan(HISTORY_INTERVAL_MS);
});
