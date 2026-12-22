import { describe, expect, it } from "vitest";
import { FeedSourceError } from "./killmail-feed.port";

describe("FeedSourceError", () => {
  it("carries the failure kind, requested pause, and retryability", () => {
    const error = new FeedSourceError("blocked", "rateLimited", 7_200_000);
    expect(error).toMatchObject({
      message: "blocked",
      kind: "rateLimited",
      retryAfterMs: 7_200_000,
      retryable: false,
    });
  });
});
