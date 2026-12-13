import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import {
  isCurrentLogLine,
  LOG_LINE_MAX_AGE_MS,
  LOG_LINE_MAX_AHEAD_MS,
  type LogLine,
} from "./log-line.value";

const now = new Date("2026-01-02T03:00:00Z");
const at = (offsetMs: number): LogLine => ({
  kind: "chat",
  channel: "Sample Intel",
  time: new Date(now.getTime() + offsetMs),
  speaker: "Scout One",
  text: "AB-123 clr",
  characterId: toCharacterId(1),
});

describe("isCurrentLogLine", () => {
  it("takes lines from the last 35 minutes and a little ahead", () => {
    expect(isCurrentLogLine(at(-LOG_LINE_MAX_AGE_MS), now)).toBe(true);
    expect(isCurrentLogLine(at(-LOG_LINE_MAX_AGE_MS - 1), now)).toBe(false);
    expect(isCurrentLogLine(at(LOG_LINE_MAX_AHEAD_MS), now)).toBe(true);
    expect(isCurrentLogLine(at(LOG_LINE_MAX_AHEAD_MS + 1), now)).toBe(false);
  });
});
