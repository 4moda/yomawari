import { describe, expect, it } from "vitest";
import { createIntelMessageReceived } from "./intel-message-received.event";

describe("createIntelMessageReceived", () => {
  it("keeps only the message's fields, frozen", () => {
    const line = {
      channel: "Sample Intel",
      time: new Date("2026-01-02T03:04:05Z"),
      speaker: "Scout One",
      text: "AB-123 clr",
      kind: "chat",
    };

    const event = createIntelMessageReceived(line);

    expect(Object.keys(event)).toEqual(["channel", "time", "speaker", "text"]);
    expect(Object.isFrozen(event)).toBe(true);
  });
});
