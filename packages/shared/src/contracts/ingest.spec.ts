import { describe, expect, it } from "vitest";
import { INGEST_EVENTS_MAX, INGEST_NAME_MAX_LENGTH, INGEST_TEXT_MAX_LENGTH } from "./ingest";

describe("ingest shared constants", () => {
  it("limits the lines of one batch and the length of a line", () => {
    expect(INGEST_EVENTS_MAX).toBe(200);
    expect(INGEST_TEXT_MAX_LENGTH).toBe(1000);
    expect(INGEST_NAME_MAX_LENGTH).toBe(100);
  });
});
