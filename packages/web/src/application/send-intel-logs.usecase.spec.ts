import type { IngestEventDto } from "@yomawari/shared/ingest";
import { describe, expect, it, vi } from "vitest";
import type { IngestApi } from "./ingest-api.port";
import type { LogFile, LogFolder } from "./log-folder.port";
import { IntelLogSender, LIST_EVERY_MS } from "./send-intel-logs.usecase";

const NOW = new Date("2026-12-14T12:00:00Z");
const NORTH = "North_Intel_20261214_110000_91000001.txt";
const header = (channel: string) => `\uFEFF\r\n  Channel Name:    ${channel}\r\n\r\n`;
/** A made-up line, `seconds` before NOW. */
const line = (seconds: number, text: string) => {
  const time = new Date(NOW.getTime() - seconds * 1000).toISOString();
  const stamp = `${time.slice(0, 10).replaceAll("-", ".")} ${time.slice(11, 19)}`;
  return `\uFEFF[ ${stamp} ] Some Pilot > ${text}\r\n`;
};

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

function setUp(files: Record<string, string>) {
  const open = vi.fn<LogFolder["open"]>((name) => Promise.resolve(textFile(files[name] ?? "")));
  const fileNames = vi.fn(() => Promise.resolve(Object.keys(files)));
  const mayRead = vi.fn(() => Promise.resolve(true));
  const folder: LogFolder = {
    name: "Chatlogs",
    mayRead,
    askToRead: () => Promise.resolve(true),
    fileNames,
    open,
  };
  const posted: IngestEventDto[][] = [];
  const post = vi.fn<IngestApi["post"]>((events) => {
    posted.push([...events]);
    return Promise.resolve({
      kind: "ok",
      value: { accepted: events.length, duplicates: 0, ignored: 0 },
    });
  });
  const savedChannels = vi.fn(() =>
    Promise.resolve<readonly string[] | null>(["North Intel", "South Intel"]),
  );
  let now = NOW.getTime();
  const sender = new IntelLogSender(folder, { post }, savedChannels, 91000001, () => new Date(now));
  const wait = (ms: number) => {
    now += ms;
  };
  const poll = (channels = ["north intel"]) => sender.poll(channels, 10);
  const texts = () => posted.map((batch) => batch.map(({ text }) => text));
  return { open, post, poll, texts, posted, fileNames, mayRead, savedChannels, wait, sender };
}

describe("IntelLogSender", () => {
  it("reads the logs of all the user's characters, and takes a line they share once", async () => {
    const second = "North_Intel_20261214_110001_91000002.txt";
    const files = {
      [NORTH]: header("North Intel") + line(60, "both") + line(50, "first only"),
      [second]: header("North Intel") + line(60, "both"),
      "North_Intel_20261214_110002_91000003.txt": header("North Intel") + line(40, "a stranger"),
    };
    const { sender, texts } = setUp(files);
    const poll = () => sender.poll(["North Intel"], 10, () => true, [91000001, 91000002]);
    await poll();
    expect(texts()).toEqual([["both", "first only"]]);

    // The first character has left the game: the second still hears the channel.
    files[second] += line(30, "second only");
    await poll();
    expect(texts()).toEqual([["both", "first only"], ["second only"]]);
    // The first one's log gets the same line a moment later.
    files[NORTH] += line(30, "second only") + line(30, "same second");
    await poll();
    expect(texts()[2]).toEqual(["same second"]);
  });

  it("fills in the last minutes first, then sends only what is added", async () => {
    const files = {
      [NORTH]: header("North Intel") + line(900, "too old") + line(60, "first"),
    };
    const { poll, texts, posted, post } = setUp(files);

    await expect(poll()).resolves.toEqual({
      watching: ["North Intel"],
      sent: 1,
      problem: null,
    });
    files[NORTH] += line(5, "second");
    await poll();
    await poll();

    expect(texts()).toEqual([["first"], ["second"]]);
    expect(post).toHaveBeenNthCalledWith(1, posted[0], 91000001);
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
    const { poll, post, open } = setUp({
      [local]: header("Local") + line(60, "a"),
      [odd]: header("ローカル") + line(60, "b"),
      [corp]: header("Corp") + line(60, "c"),
    });

    await poll(["Local", "ローカル", "North Intel"]);

    expect(post).not.toHaveBeenCalled();
    expect(open.mock.calls.map(([name]) => name)).toEqual([odd, corp]);
  });

  it("does not open another character's log in a configured channel", async () => {
    const other = NORTH.replace("91000001", "91000002");
    const { poll, open, post } = setUp({ [other]: header("North Intel") + line(60, "other") });
    await poll();
    expect(open).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("discards a pending submission when its sender is replaced during a read", async () => {
    const file = header("North Intel") + line(60, "first");
    const { open, post, sender } = setUp({ [NORTH]: file });
    let finishRead!: (value: LogFile) => void;
    open.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = resolve;
        }),
    );
    let active = true;
    const poll = sender.poll(["North Intel"], 10, () => active);
    await vi.waitFor(() => {
      expect(open).toHaveBeenCalled();
    });
    active = false;
    finishRead(textFile(file));
    await poll;
    expect(post).not.toHaveBeenCalled();
  });

  it("opens nothing without intel channels, or a file of an old session", async () => {
    const { poll, open } = setUp({
      [NORTH]: header("North Intel") + line(60, "a"),
      "North_Intel_20261201_110000_91000001.txt": header("North Intel"),
    });

    await poll([]);
    expect(open).not.toHaveBeenCalled();
    await poll();
    expect(open.mock.calls.every(([name]) => name === NORTH)).toBe(true);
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

  it("re-reads from the beginning after truncation", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "before") };
    const { poll, texts } = setUp(files);
    await poll();

    files[NORTH] = header("North Intel") + line(5, "new");
    await poll();

    expect(texts()).toEqual([["before"], ["new"]]);
  });

  it("keeps the previous offset when a read fails mid-way", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "first") };
    const { poll, open, texts } = setUp(files);
    await poll();

    files[NORTH] += line(5, "second");
    open.mockRejectedValueOnce(new Error("locked"));
    await expect(poll()).resolves.toMatchObject({ problem: null });

    await expect(poll()).resolves.toMatchObject({ problem: null });
    expect(texts()).toEqual([["first"], ["second"]]);
  });

  it("sends at most 200 lines a request, in time order over the files", async () => {
    const many = (from: number) =>
      Array.from({ length: 150 }, (_, i) => line(from - i * 2, String(from - i * 2))).join("");
    const { poll, posted } = setUp({
      [NORTH]: header("North Intel") + many(400),
      "North_Intel_20261214_110100_91000001.txt": header("North Intel") + many(399),
    });

    await expect(poll()).resolves.toMatchObject({ sent: 300 });

    expect(posted.map((batch) => batch.length)).toEqual([200, 100]);
    const times = posted.flat().map(({ timestamp }) => timestamp);
    expect(times).toEqual([...times].sort());
  });

  it("sends a failed request again before anything newer", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "first") };
    const { poll, post, texts, wait } = setUp(files);
    post.mockResolvedValueOnce({ kind: "error", code: "internal" });

    await expect(poll()).resolves.toMatchObject({ sent: 0, problem: "send" });
    files[NORTH] += line(5, "second");
    wait(2_000);
    await expect(poll()).resolves.toMatchObject({ sent: 2, problem: null });

    expect(post.mock.calls[1]?.[0].map(({ text }) => text)).toEqual(["first", "second"]);
    expect(texts()).toEqual([["first", "second"]]);
  });

  it("backs off protected settings and ingest together, stops at an empty queue, and never replays successes", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "already applied") };
    const { poll, post, savedChannels, wait } = setUp(files);
    await expect(poll()).resolves.toMatchObject({ sent: 1 });
    files[NORTH] += line(10, "pending");
    post.mockResolvedValue({ kind: "error", code: "internal" });
    await poll();
    expect(post).toHaveBeenCalledTimes(2);

    for (const delay of [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      const before = post.mock.calls.length;
      wait(delay - 1);
      await poll();
      expect(post).toHaveBeenCalledTimes(before);
      expect(savedChannels).toHaveBeenCalledTimes(before - 2);
      wait(1);
      await poll();
      expect(post).toHaveBeenCalledTimes(before + 1);
      expect(savedChannels).toHaveBeenCalledTimes(before - 1);
      expect(post.mock.calls.at(-1)?.[0].map(({ text }) => text)).toEqual(["pending"]);
    }

    wait(10 * 60_000);
    await expect(poll()).resolves.toMatchObject({ sent: 1, problem: null });
    expect(post).toHaveBeenCalledTimes(8);
    expect(savedChannels).toHaveBeenCalledTimes(6);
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
    const { poll, texts, wait } = setUp(files);
    await poll();

    wait(LIST_EVERY_MS);
    files["North_Intel_20261214_110100_91000001.txt"] =
      header("North Intel") + line(90, "late") + line(30, "same second");
    await poll();

    expect(texts()).toEqual([["newer"], ["same second"]]);
  });

  it("reads a file again at the next poll after a failed read", async () => {
    const { poll, open, texts } = setUp({ [NORTH]: header("North Intel") + line(60, "a") });
    open.mockRejectedValueOnce(new Error("being written"));

    await expect(poll()).resolves.toMatchObject({ problem: null });
    await poll();

    expect(texts()).toEqual([["a"]]);
  });

  it("tells of failed reads only from the second in a row, until one succeeds", async () => {
    const { poll, open } = setUp({ [NORTH]: header("North Intel") + line(60, "a") });
    const problems = async (times: number) => {
      const seen = [];
      for (let i = 0; i < times; i += 1) seen.push((await poll()).problem);
      return seen;
    };
    const fail = () => open.mockRejectedValueOnce(new Error("being written"));

    fail();
    fail();
    expect(await problems(3)).toEqual([null, "read", null]);
    fail();
    expect(await problems(2)).toEqual([null, null]);
  });

  it("lists the folder now and then, and takes a new session's file", async () => {
    const files: Record<string, string> = { [NORTH]: header("North Intel") + line(60, "old") };
    const { poll, texts, fileNames, wait } = setUp(files);
    await poll();

    files["North_Intel_20261214_120000_91000001.txt"] =
      header("North Intel") + line(1, "new session");
    wait(LIST_EVERY_MS - 1);
    await poll();
    expect(fileNames).toHaveBeenCalledTimes(1);
    wait(1);
    await poll();

    expect(texts()).toEqual([["old"], ["new session"]]);
  });

  it("drops the waiting lines of a channel that was removed", async () => {
    const { poll, post, texts, wait } = setUp({
      [NORTH]: header("North Intel") + line(60, "north"),
      "South_Intel_20261214_110000_91000001.txt": header("South Intel") + line(60, "south"),
    });
    post.mockResolvedValueOnce({ kind: "error", code: "internal" });
    await poll(["North Intel", "South Intel"]);

    wait(2_000);
    await poll(["South Intel"]);

    expect(texts()).toEqual([["south"]]);
  });

  it("asks for the saved channels before it goes on after a failure", async () => {
    const { poll, post, savedChannels, wait } = setUp({
      [NORTH]: header("North Intel") + line(60, "a"),
    });
    post.mockResolvedValueOnce({ kind: "error", code: "internal" });
    await poll();
    expect(savedChannels).not.toHaveBeenCalled();

    savedChannels.mockResolvedValueOnce(null);
    wait(2_000);
    await expect(poll()).resolves.toMatchObject({ problem: "send" });
    // Removed on another device, while this tab still has the old settings.
    savedChannels.mockResolvedValueOnce([]);
    wait(4_000);
    await poll();

    expect(post).toHaveBeenCalledTimes(1);
  });

  it("never reads a line of a file that is Local by its ID", async () => {
    const { poll, post } = setUp({
      "Lokal_20261214_110000_91000001.txt": `  Channel ID:      local\n${header("Lokal")}${line(60, "a")}`,
    });

    await expect(poll(["Lokal"])).resolves.toMatchObject({ watching: [] });

    expect(post).not.toHaveBeenCalled();
  });

  it("keeps saying logged out after the waiting lines are too old, until one gets through", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "a") };
    const { poll, post, wait } = setUp(files);
    post.mockResolvedValueOnce({ kind: "error", code: "unauthorized" });
    await poll();

    wait(11 * 60_000);
    await expect(poll()).resolves.toMatchObject({ problem: "loggedOut" });
    files[NORTH] += line(-11 * 60, "later");

    await expect(poll()).resolves.toMatchObject({ problem: null, sent: 1 });
  });

  it("counts the accepted lines, and says when the server ignores all of them", async () => {
    const files = { [NORTH]: header("North Intel") + line(60, "a") };
    const { poll, post } = setUp(files);
    post.mockResolvedValueOnce({ kind: "ok", value: { accepted: 0, duplicates: 0, ignored: 1 } });

    await expect(poll()).resolves.toMatchObject({ sent: 0, problem: "ignored" });
    files[NORTH] += line(5, "b");

    await expect(poll()).resolves.toMatchObject({ sent: 1, problem: null });
  });

  it("says when lines written just now are too old for this PC's clock", async () => {
    const files = { [NORTH]: header("North Intel") };
    const { poll, post, wait } = setUp(files);
    await poll();

    wait(20 * 60_000);
    files[NORTH] += line(0, "a");

    await expect(poll()).resolves.toMatchObject({ problem: "ignored" });
    expect(post).not.toHaveBeenCalled();
  });

  it("says when the folder may no longer be read", async () => {
    const { poll, open, mayRead } = setUp({ [NORTH]: header("North Intel") });
    open.mockRejectedValue(new DOMException("revoked", "NotAllowedError"));
    mayRead.mockResolvedValue(false);

    await expect(poll()).resolves.toMatchObject({ problem: "permission" });
  });
});
