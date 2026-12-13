import { describe, expect, it } from "vitest";
import {
  channelNameOf,
  isLocalChannel,
  parseChatLines,
  parseLogFileName,
} from "./chat-log.service";

describe("parseLogFileName", () => {
  it("reads the start time and the character from the end of the name", () => {
    expect(parseLogFileName("North_Intel_20261214_030405_91000001.txt")).toEqual({
      prefix: "North_Intel",
      startedAt: Date.parse("2026-12-14T03:04:05Z"),
      characterId: 91000001,
    });
  });

  it("refuses other files", () => {
    expect(parseLogFileName("20261214_030405.txt")).toBeNull();
    expect(parseLogFileName("notes.txt")).toBeNull();
  });
});

describe("isLocalChannel", () => {
  it("knows Local in English and Japanese, whatever the case", () => {
    expect(["Local", " LOCAL ", "ローカル"].every(isLocalChannel)).toBe(true);
    expect(isLocalChannel("Local Intel")).toBe(false);
  });
});

describe("channelNameOf", () => {
  const header = "\uFEFF\r\n  Channel ID:      player_1\r\n  Channel Name:    North Intel\r\n";

  it("reads the name from the header", () => {
    expect(channelNameOf(header)).toBe("North Intel");
  });

  it("waits for the whole line", () => {
    expect(channelNameOf("  Channel Name:    North In")).toBeNull();
    expect(channelNameOf("no header here\n")).toBeNull();
  });
});

describe("parseChatLines", () => {
  it("reads the chat lines, with or without a byte order mark, and nothing else", () => {
    const text =
      "  Session started: 2026.12.14 03:00:00\r\n" +
      "\uFEFF[ 2026.12.14 03:04:05 ] Some Pilot > made up > report\r\n" +
      "[ 2026.12.14 03:04:06 ] Other Pilot > clr\n" +
      "a continued message\r\n";

    expect(parseChatLines(text)).toEqual([
      { timestamp: "2026-12-14T03:04:05Z", speaker: "Some Pilot", text: "made up > report" },
      { timestamp: "2026-12-14T03:04:06Z", speaker: "Other Pilot", text: "clr" },
    ]);
  });

  it("leaves out an impossible time", () => {
    expect(parseChatLines("[ 2026.13.14 03:04:05 ] Some Pilot > nv")).toEqual([]);
  });
});
