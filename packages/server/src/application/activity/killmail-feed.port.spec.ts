import { describe, expect, it } from "vitest";
import { FeedSourceError } from "./killmail-feed.port";

describe("FeedSourceError", () => {
  it("carries the status and the server's requested pause", () => {
    const error = new FeedSourceError("blocked", 429, 7200);
    expect(error).toMatchObject({ message: "blocked", status: 429, retryAfterSeconds: 7200 });
  });
});
