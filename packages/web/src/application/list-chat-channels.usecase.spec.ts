import { describe, expect, it, vi } from "vitest";
import { listChatChannels, readLogHeader } from "./list-chat-channels.usecase";
import type { LogFile, LogFolder } from "./log-folder.port";

const header = (channel: string) => `\uFEFF\r\n  Channel Name:    ${channel}\r\n`;

function textFile(content: string): LogFile {
  return {
    size: content.length,
    hasPartialChar: false,
    readRange: ({ start = 0, maxBytes, fromEnd = false, completeLines = false } = {}) => {
      const lower = Math.min(start, content.length);
      const startOffset =
        fromEnd && maxBytes !== undefined ? Math.max(lower, content.length - maxBytes) : lower;
      const endOffset =
        !fromEnd && maxBytes !== undefined
          ? Math.min(content.length, startOffset + maxBytes)
          : content.length;
      const raw = content.slice(startOffset, endOffset);
      const taken = completeLines ? raw.lastIndexOf("\n") + 1 : raw.length;
      return Promise.resolve({
        text: raw.slice(0, taken),
        startOffset,
        nextOffset: startOffset + taken,
        skippedStart: startOffset > lower,
      });
    },
  };
}

function folderOf(files: Record<string, string>) {
  const open = vi.fn<LogFolder["open"]>((name) => Promise.resolve(textFile(files[name] ?? "")));
  const folder: LogFolder = {
    name: "Chatlogs",
    mayRead: () => Promise.resolve(true),
    askToRead: () => Promise.resolve(true),
    fileNames: () => Promise.resolve(Object.keys(files)),
    open,
  };
  return { folder, open };
}

const now = new Date("2026-12-14T12:00:00Z");

describe("readLogHeader", () => {
  it("reads the header, or null without one", async () => {
    const { folder } = folderOf({ a: header("North Intel"), b: "" });

    await expect(readLogHeader(folder, "a")).resolves.toMatchObject({ channel: "North Intel" });
    await expect(readLogHeader(folder, "b")).resolves.toBeNull();
  });
});

describe("listChatChannels", () => {
  it("lists each recent channel once, by the header's name", async () => {
    const { folder, open } = folderOf({
      "North_Intel_20261213_010000_91000001.txt": header("North Intel"),
      "North_Intel_20261214_010000_91000001.txt": header("North Intel"),
      "North_Intel_20261214_010000_91000002.txt": header("North Intel"),
      "Corp_20261214_010000_91000001.txt": header("Corp"),
      "Gone_20261001_010000_91000001.txt": header("Gone"),
      "notes.txt": "",
    });

    await expect(listChatChannels(folder, now)).resolves.toEqual(["Corp", "North Intel"]);
    // The older file of the same channel and character is not opened, nor the old channel.
    expect(open).toHaveBeenCalledTimes(3);
  });

  it("never opens a Local log, nor offers one by its header", async () => {
    const { folder, open } = folderOf({
      "Local_20261214_010000_91000001.txt": header("Local"),
      "ローカル_20261214_010000_91000001.txt": header("ローカル"),
      "Odd_20261214_010000_91000001.txt": header("Local"),
      "Lokal_20261214_010000_91000001.txt": `  Channel ID:      local\n${header("Lokal")}`,
    });

    await expect(listChatChannels(folder, now)).resolves.toEqual([]);
    expect(open.mock.calls).toEqual([
      ["Odd_20261214_010000_91000001.txt"],
      ["Lokal_20261214_010000_91000001.txt"],
    ]);
  });
});
