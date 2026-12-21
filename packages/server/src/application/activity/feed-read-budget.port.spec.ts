import { expect, it } from "vitest";
import { FeedReadDeferred } from "./feed-read-budget.port";

it("reports when a deferred upstream read can be attempted", () => {
  expect(new FeedReadDeferred(123)).toMatchObject({ retryAtMs: 123 });
});
