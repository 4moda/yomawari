// @vitest-environment node
// jsdom's Blob cannot give its bytes; Node's can, as a browser's does.
import type { IngestEventDto } from "@yomawari/shared/ingest";
import { describe, expect, it, vi } from "vitest";
import type { IngestApi } from "./ingest-api.port";
import type { LogFolder } from "./log-folder.port";
import { IntelLogSender } from "./send-intel-logs.usecase";

const NOW = new Date("2026-12-14T12:00:00Z");
const NORTH = "North_Intel_20261214_110000_91000001.txt";
const header = (channel: string) => `\uFEFF\r\n  Channel Name:    ${channel}\r\n\r\n`;
/** A made-up line, `seconds` before NOW. */
const line = (seconds: number, text: string) => {
  const time = new Date(NOW.getTime() - seconds * 1000).toISOString();
  const stamp = `${time.slice(0, 10).replaceAll("-", ".")} ${time.slice(11, 19)}`;
  return `\uFEFF[ ${stamp} ] Some Pilot > ${text}\r\n`;
};

function setUp(files: Record<string, string>) {
  const read = vi.fn<LogFolder["read"]>((name) =>
    Promise.resolve(new Blob([Buffer.from(files[name] ?? "", "utf16le")])),
  );
  const folder: LogFolder = {
    name: "Chatlogs",
    mayRead: () => Promise.resolve(true),
    askToRead: () => Promise.resolve(true),
    fileNames: () => Promise.resolve(Object.keys(files)),
    read,
  };
  const posted: IngestEventDto[][] = [];
  const post = vi.fn<IngestApi["post"]>((events) => {
    posted.push([...events]);
    return Promise.resolve({
      kind: "ok",
      value: { accepted: events.length, duplicates: 0, ignored: 0 },
    });
  });
  const sender = new IntelLogSender(folder, { post }, () => NOW);
  const poll = (channels = ["north intel"]) => sender.poll(channels, 10);
  const texts = () => posted.map((batch) => batch.map(({ text }) => text));
  return { read, post, poll, texts, posted };
}

describe("IntelLogSender", () => {
  it("fills in the last minutes first, then sends only what is added", async () => {
    const files = {
      [NORTH]: header("North Intel") + line(900, "too old") + line(60, "first"),
    };
    const { poll, texts, posted } = setUp(files);

    await expect(poll()).resolves.toEqual({
      watching: ["North Intel"],
      sent: 1,
      problem: null,
    });
    files[NORTH] += line(5, "second");
    await poll();
    await poll();

    expect(texts()).toEqual([["first"], ["second"]]);
    expect(posted[0]?.[0]).toEqual({
      kind: "chat",
      channel: "North Intel",
      timestamp: "2026-12-14T11:59:00Z",
      speaker: "Some Pilot",
      text: "first",
      characterId: 91000001,
    });
  });

  it("reads only the configured channels, and never Local", async () => {
    const local = "Local_20261214_110000_91000001.txt";
    const odd = "Odd_20261214_110000_91000001.txt";
    const corp = "Corp_20261214_110000_91000001.txt";
    const { poll, post, read } = setUp({
      [local]: header("Local") + line(60, "a"),
      [odd]: header("ローカル") + line(60, "b"),
      [corp]: header("Corp") + line(60, "c"),
    });

    await poll(["Local", "ローカル", "North Intel"]);

    expect(post).not.toHaveBeenCalled();
    expect(read.mock.calls.map(([name]) => name)).toEqual([odd, corp]);
  });

  it("opens nothing without intel channels, or a file of an old session", async () => {
    const { poll, read } = setUp({
      [NORTH]: header("North Intel") + line(60, "a"),
      "North_Intel_20261201_110000_91000001.txt": header("North Intel"),
    });

    await poll([]);
    expect(read).not.toHaveBeenCalled();
    await poll();
    expect(read.mock.calls.every(([name]) => name === NORTH)).toBe(true);
  });

  it("waits for the end of a line that may be half written", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "whole") };
    const { poll, texts } = setUp(files);
    await poll();

    const next = line(30, "in two parts");
    files[NORTH] += next.slice(0, -10);
    await poll();
    expect(texts()).toEqual([["whole"]]);
    files[NORTH] += next.slice(-10);
    await poll();

    expect(texts()).toEqual([["whole"], ["in two parts"]]);
  });

  it("takes a last line without a line break once the file stops growing", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "no break").trimEnd() };
    const { poll, texts } = setUp(files);

    await poll();
    expect(texts()).toEqual([]);
    await poll();
    await poll();

    expect(texts()).toEqual([["no break"]]);
  });

  it("sends at most 200 lines a request, in time order over the files", async () => {
    const many = (from: number) =>
      Array.from({ length: 150 }, (_, i) => line(from - i * 2, String(from - i * 2))).join("");
    const { poll, posted } = setUp({
      [NORTH]: header("North Intel") + many(400),
      "North_Intel_20261214_110000_91000002.txt": header("North Intel") + many(399),
    });

    await expect(poll()).resolves.toMatchObject({ sent: 300 });

    expect(posted.map((batch) => batch.length)).toEqual([200, 100]);
    const times = posted.flat().map(({ timestamp }) => timestamp);
    expect(times).toEqual([...times].sort());
  });

  it("sends a failed request again before anything newer", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "first") };
    const { poll, post, texts } = setUp(files);
    post.mockResolvedValueOnce({ kind: "error", code: "internal" });

    await expect(poll()).resolves.toMatchObject({ sent: 0, problem: "send" });
    files[NORTH] += line(5, "second");
    await expect(poll()).resolves.toMatchObject({ sent: 2, problem: null });

    expect(post.mock.calls[1]?.[0].map(({ text }) => text)).toEqual(["first", "second"]);
    expect(texts()).toEqual([["first", "second"]]);
  });

  it("says when the server no longer knows the sender", async () => {
    const { poll, post } = setUp({ [NORTH]: header("North Intel") + line(60, "a") });
    post.mockResolvedValue({ kind: "error", code: "unauthorized" });

    await expect(poll()).resolves.toMatchObject({ problem: "loggedOut" });
  });

  it("sends no line older than one already queued for the channel", async () => {
    const files: Record<string, string> = {
      [NORTH]: header("North Intel") + line(30, "newer"),
    };
    const { poll, texts } = setUp(files);
    await poll();

    files["North_Intel_20261214_110000_91000002.txt"] =
      header("North Intel") + line(90, "late") + line(30, "newer");
    await poll();

    expect(texts()).toEqual([["newer"], ["newer"]]);
  });

  it("reads a file again at the next poll after a failed read", async () => {
    const { poll, read, texts } = setUp({ [NORTH]: header("North Intel") + line(60, "a") });
    read.mockRejectedValueOnce(new Error("being written"));

    await expect(poll()).resolves.toMatchObject({ problem: "read" });
    await poll();

    expect(texts()).toEqual([["a"]]);
  });
});
