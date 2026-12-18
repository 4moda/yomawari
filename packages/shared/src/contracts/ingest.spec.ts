import { describe, expect, it } from "vitest";
import {
  INGEST_EVENTS_MAX,
  INGEST_EVENTS_PATH,
  INGEST_MAX_BODY_BYTES,
  INGEST_NAME_MAX_LENGTH,
  INGEST_TEXT_MAX_LENGTH,
} from "./ingest";

describe("ingest shared constants", () => {
  it("exports the API path, and a body limit that holds a full request", () => {
    expect(INGEST_EVENTS_PATH).toBe("/api/ingest/events");
    // Three UTF-8 bytes per character, and some for the rest of each line.
    const perLine = 3 * (INGEST_TEXT_MAX_LENGTH + 2 * INGEST_NAME_MAX_LENGTH) + 200;
    expect(INGEST_EVENTS_MAX * perLine).toBeLessThan(INGEST_MAX_BODY_BYTES);
  });
});
