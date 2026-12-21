import { expect, it } from "vitest";
import { MAX_FEED_HISTORY_FILES } from "./feed-publication.port";

it("uses a finite history work limit per generation", () => {
  expect(MAX_FEED_HISTORY_FILES).toBe(20_000);
});
