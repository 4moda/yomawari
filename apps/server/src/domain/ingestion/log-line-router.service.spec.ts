import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { routeLogLine } from "./log-line-router.service";
import type { LogLine } from "./log-line.value";

const line: LogLine = {
  kind: "chat",
  channel: "Sample Intel",
  time: new Date("2026-01-02T03:04:05Z"),
  speaker: "Scout One",
  text: "AB-123 clr",
  characterId: toCharacterId(1),
};

describe("routeLogLine", () => {
  it("turns a chat line of an intel channel into IntelMessageReceived", () => {
    expect(routeLogLine(line, ["sample intel"])).toEqual({
      channel: "Sample Intel",
      time: line.time,
      speaker: "Scout One",
      text: "AB-123 clr",
    });
  });

  it("takes no other channel and no game log line", () => {
    expect(routeLogLine(line, ["Other Intel"])).toBeNull();
    expect(routeLogLine(line, [])).toBeNull();
    expect(routeLogLine({ ...line, kind: "game" }, ["Sample Intel"])).toBeNull();
  });
});
