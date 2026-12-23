import { describe, expect, it } from "vitest";
import {
  isLocalChannel,
  lastLocalMove,
  learnMoveWording,
  localLogKind,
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

  it("gives no start time for an impossible date", () => {
    expect(parseLogFileName("Local_20260230_030405_42.txt")?.startedAt).toBeNaN();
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

describe("localLogKind", () => {
  const chat = "[ 2026.12.16 03:04:05 ] Pilot > hello\n";

  it("knows Local by the channel ID, whatever the channel is called", () => {
    expect(localLogKind("  Channel ID: local\r\n  Channel Name: Lokal\r\n")).toBe("local");
    expect(localLogKind("  Channel ID: player_1\n  Channel Name: Local\n")).toBe("other");
  });

  it("does not take chat or a doubled ID for the header", () => {
    expect(localLogKind(chat + "Channel ID: local\nChannel Name: Local\n")).toBe("other");
    expect(localLogKind("Channel ID: local\nChannel ID: x\nChannel Name: Local\n")).toBe("other");
  });

  it("waits while the header is being written", () => {
    expect(localLogKind("")).toBe("incomplete");
    expect(localLogKind("Channel ID: local\n")).toBe("incomplete");
    expect(localLogKind("Channel ID: local\nChannel Name: Local")).toBe("incomplete");
  });
});

// The Japanese line has the form of a real one; the third language is made up.
describe("the wording of a move", () => {
  const systems = new Set(["Jita", "New Caldari", "Caldari", "J-GAMP"]);
  const row = (speaker: string, text: string, time = "03:04:05") =>
    `\uFEFF[ 2026.12.14 ${time} ] ${speaker} > ${text}\r\n`;

  it.each([
    ["EVE System", "Channel changed to Local : ", ""],
    ["EVE システム", "チャンネル名が ローカル : ", "* に変更されました"],
    ["EVE-Xyz", "Kanalo nun estas Loka: ", " (nova)"],
  ])("is learned from the first line of %s", (speaker, before, after) => {
    const start = "  Channel ID: local\r\n\r\n" + row(speaker, `${before}New Caldari${after}`);
    const wording = learnMoveWording(start, systems);
    expect(wording).toEqual({ speaker, before, after });
    if (wording === null) return;

    const log =
      start +
      row(speaker, `${before}J-GAMP${after}`, "03:05:00") +
      row("Some Pilot", `${before}Jita${after}`, "03:06:00") +
      row(speaker, "Something about Jita", "03:07:00") +
      "a continued message\r\n";
    expect(lastLocalMove(log, wording, systems)).toEqual({
      timestamp: "2026-12-14T03:05:00Z",
      system: "J-GAMP",
    });
  });

  it("is not learned from a player, a bare name, a later line or an unknown system", () => {
    const move = row("EVE System", "Channel changed to Local : Jita");
    for (const start of [
      row("Some Pilot", "going to Jita") + move,
      row("EVE System", "Jita"),
      row("EVE System", "Channel changed to Local : Jitaa"),
      row("EVE System", "welcome") + move,
      move.trimEnd(),
      "",
    ])
      expect(learnMoveWording(start, systems)).toBeNull();
  });

  it("gives no move when the last one is to an unknown system or at an impossible time", () => {
    const wording = { speaker: "EVE System", before: "Channel changed to Local : ", after: "" };
    const move = row("EVE System", "Channel changed to Local : Jita");
    expect(lastLocalMove(move + move.replace("Jita", "Elsewhere"), wording, systems)).toBeNull();
    expect(lastLocalMove(move + move.replace("12.14", "02.30"), wording, systems)).toBeNull();
    // A line still being written does not count yet.
    expect(
      lastLocalMove(move + move.replace("Jita", "Elsewhere").trimEnd(), wording, systems),
    ).toMatchObject({ system: "Jita" });
  });
});
