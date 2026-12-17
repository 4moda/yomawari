import { describe, expect, it } from "vitest";
import {
  isLocalChannel,
  parseChatLines,
  parseLogFileName,
  parseLogHeader,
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

describe("parseLogHeader", () => {
  const header = (id: string, name: string) =>
    `  Channel ID:      ${id}\r\n  Channel Name:    ${name}\r\n`;

  it("reads the channel's name", () => {
    expect(parseLogHeader(header("player_1", "North Intel"))).toEqual({
      channel: "North Intel",
      isLocal: false,
    });
  });

  it("knows Local by its ID, whatever the client calls it, or by its name", () => {
    expect(parseLogHeader(header("local", "Lokal"))?.isLocal).toBe(true);
    expect(parseLogHeader(header("player_2", "Local"))?.isLocal).toBe(true);
  });

  it("waits for the whole line", () => {
    expect(parseLogHeader("  Channel Name:    North In")).toBeNull();
    expect(parseLogHeader("no header here\n")).toBeNull();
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

// Synthetic examples only; untranslated system messages are unsupported.
describe("Local movement", () => {
  it("accepts only complete English system lines with valid dates", async () => {
    const { parseLocalMoves } = await import("./chat-log.service");
    expect(
      parseLocalMoves(
        "[ 2026.02.28 01:02:03 ] EVE System > Channel changed to Local : Test-1\r\n" +
          "[ 2026.02.30 01:02:03 ] EVE System > Channel changed to Local : Test-2\n" +
          "[ 2026.02.28 01:02:03 ] Pilot > Channel changed to Local : Test-3\n" +
          "[ 2026.02.28 01:02:03 ] EVE System > 別の言語\n" +
          "[ 2026.02.28 01:02:03 ] EVE System > Channel changed to Local : Partial",
      ),
    ).toEqual([{ timestamp: "2026-02-28T01:02:03Z", system: "Test-1" }]);
  });
  it("selects only a valid Local file for the exact safe character ID", async () => {
    const { selectLocalLog } = await import("./chat-log.service");
    const text = "  Channel ID: local\n  Channel Name: Local\n";
    const valid = { name: "Local_20261214_030405_42.txt", headerPrefix: text };
    expect(
      selectLocalLog(
        [
          { name: "Local_20260230_030405_42.txt", headerPrefix: text },
          { name: "Local_20261215_030405_43.txt", headerPrefix: text },
          { name: "Intel_20261215_030405_42.txt", headerPrefix: text },
          {
            name: "Local_20261215_030405_42.txt",
            headerPrefix: "Channel ID: other\nChannel Name: Local\n",
          },
          valid,
        ],
        42,
      ),
    ).toEqual(valid.name);
    const forged = {
      name: "Local_20261216_030405_42.txt",
      headerPrefix: "[ 2026.12.16 03:04:05 ] Pilot > hello\n" + text,
    };
    const duplicate = {
      name: "Local_20261217_030405_42.txt",
      headerPrefix: text + "Channel ID: other\n",
    };
    const partial = {
      name: "Local_20261218_030405_42.txt",
      headerPrefix: "Channel ID: local\nChannel Name: Local",
    };
    const tie = { name: "local_20261214_030405_42.txt", headerPrefix: text };
    expect(selectLocalLog([forged, duplicate, partial, tie, valid], 42)).toBe(valid.name);
    expect(selectLocalLog([valid], Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  });
});
