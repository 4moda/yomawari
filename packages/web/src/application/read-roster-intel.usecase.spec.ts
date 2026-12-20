import { createIntelDictionary } from "@yomawari/shared/domain/intel/intel-dictionary.value";
import { IntelInterpreter } from "@yomawari/shared/domain/intel/intel-interpreter.service";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { expect, it, vi } from "vitest";
import type { LogFolder } from "./log-folder.port";
import { ReadRosterIntel } from "./read-roster-intel.usecase";

const now = Date.parse("2026-12-18T10:05:00.000Z");
const checked = [
  { characterId: 90000001, characterName: "Pilot Alpha" },
  { characterId: 90000002, characterName: "Pilot Bravo" },
];
const alpha = "Intel_20261218_100000_90000001.txt";
const bravo = "Intel_20261218_100000_90000002.txt";
const elsewhere = "Intel_20261218_100000_90000003.txt";
const bad = "Intel_20261218_095959_90000001.txt";
const local = "Local_20261218_100000_90000001.txt";
const otherChannel = "Private_20261218_100000_90000001.txt";
const damagedDate = "Intel_20261240_100000_90000001.txt";
const old = "Intel_20261215_100000_90000001.txt";
const future = "Intel_20261218_120000_90000001.txt";
const line = "[ 2026.12.18 10:04:20 ] Private Speaker > Jita +2 PRIVATE-BODY";
const later = "[ 2026.12.18 10:04:21 ] Private Speaker > Jita clr";
const heading = (listener: string) =>
  `\uFEFF----------------\r\n  Channel Name: Intel\r\n  Listener: ${listener}\r\n\r\n`;

function bytes(text: string) {
  return new Blob([Uint16Array.from({ length: text.length }, (_, i) => text.charCodeAt(i))]);
}

function setup(files: Map<string, Blob>, channels = ["Intel"], clock = () => now) {
  const requesting = vi.fn<LogFolder["read"]>(async (fileName) => {
    await Promise.resolve();
    const file = files.get(fileName);
    if (file === undefined) throw new Error("Missing fixture");
    return file;
  });
  const allowed = vi.fn<LogFolder["mayRead"]>().mockResolvedValue(true);
  const listing = vi.fn<LogFolder["fileNames"]>().mockImplementation(async () => {
    await Promise.resolve();
    return [...files.keys()];
  });
  const folder: LogFolder = {
    name: "fixture",
    mayRead: allowed,
    askToRead: vi.fn(),
    fileNames: listing,
    read: requesting,
  };
  const dictionary = createIntelDictionary([{ id: toSystemId(30000142), name: "Jita" }], []);
  const reader = new ReadRosterIntel(folder, new IntelInterpreter(dictionary), clock);
  const scan = (signal = new AbortController().signal) =>
    reader.scan(checked, channels, 15, signal);
  return { requesting, allowed, listing, scan, reader };
}

it("filters before opening and returns one jointly attributed report with incremental cursors", async () => {
  const a = heading("Pilot Alpha") + line + "\r\n";
  const b = heading("Pilot Bravo") + line + "\r\n";
  const wrong = bytes(heading("Pilot Bravo") + line + "\r\n");
  const ranges = vi.spyOn(wrong, "slice");
  const files = new Map([
    [alpha, bytes(a)],
    [bravo, bytes(b)],
    [bad, wrong],
    ...[elsewhere, local, otherChannel, damagedDate, old, future].map((name): [string, Blob] => [
      name,
      bytes(a),
    ]),
  ]);
  const { scan, requesting, listing, reader } = setup(files);
  const first = {
    kind: "ok",
    newlyAppendedIds: [],
    lateObserverAppends: [],
    reports: [
      {
        id: 1,
        observerIds: [90000001, 90000002],
        systemId: 30000142,
        status: "sighting",
        count: 2,
        observedAt: "2026-12-18T10:04:20Z",
      },
    ],
  };
  const output = await scan();
  expect(output).toEqual(first);
  for (const value of [output, reader]) {
    expect(JSON.stringify(value)).not.toMatch(/Private Speaker|PRIVATE-BODY|"key"/);
  }
  expect(listing).toHaveBeenCalledOnce();
  expect(requesting.mock.calls.map(([name]) => name)).toEqual([alpha, bravo, bad]);
  expect(ranges).toHaveBeenCalledOnce();
  expect(await scan()).toEqual(first);
  files.set(alpha, bytes(a + later));
  expect(await scan()).toEqual(first);
  files.set(alpha, bytes(a + later + "\r\n"));
  expect(await scan()).toEqual({
    kind: "ok",
    newlyAppendedIds: [2],
    lateObserverAppends: [],
    reports: [
      {
        id: 2,
        observerIds: [90000001],
        systemId: 30000142,
        status: "clear",
        count: null,
        observedAt: "2026-12-18T10:04:21Z",
      },
      ...first.reports,
    ],
  });
});

it("pairs repetitions by occurrence and adds late attribution without replacing the event", async () => {
  const a = heading("Pilot Alpha") + (line + "\r\n").repeat(2);
  const b = heading("Pilot Bravo") + line + "\r\n";
  const files = new Map([[alpha, bytes(a)]]);
  const { scan } = setup(files);
  expect(await scan()).toMatchObject({
    kind: "ok",
    reports: [
      { id: 1, observerIds: [90000001] },
      { id: 2, observerIds: [90000001] },
    ],
  });
  files.set(bravo, bytes(b));
  expect(await scan()).toMatchObject({
    kind: "ok",
    newlyAppendedIds: [],
    lateObserverAppends: [], // A matching line in a newly discovered file is still a baseline.
    reports: [
      { id: 1, observerIds: [90000001, 90000002] },
      { id: 2, observerIds: [90000001] },
    ],
  });
  files.set(bravo, bytes(b + line + "\r\n"));
  const appended = await scan();
  expect(appended).toMatchObject({
    kind: "ok",
    newlyAppendedIds: [],
    lateObserverAppends: [{ eventId: 2, observerId: 90000002 }],
    reports: [
      { id: 1, observerIds: [90000001, 90000002] },
      { id: 2, observerIds: [90000001, 90000002] },
    ],
  });
  expect(JSON.stringify(appended)).not.toMatch(/Private Speaker|PRIVATE-BODY|"key"/);
  expect(await scan()).toMatchObject({ kind: "ok", lateObserverAppends: [] });
});

it("does not combine distinct exact authors, contents or verified channel identities", async () => {
  const intelHeader = (listener: string, id: string) =>
    `  Channel ID: ${id}\r\n` + heading(listener);
  const other = otherChannel.replace("90000001", "90000002");
  const files = new Map([
    [alpha, bytes(intelHeader("Pilot Alpha", "player_1") + line + "\r\n")],
    [
      bravo,
      bytes(
        intelHeader("Pilot Bravo", "player_1") +
          line.replace("Private Speaker", "A Different Speaker") +
          "\r\n" +
          line.replace("PRIVATE-BODY", "Different body") +
          "\r\n",
      ),
    ],
    [
      other,
      bytes(
        intelHeader("Pilot Bravo", "player_2").replace(
          "Channel Name: Intel",
          "Channel Name: Private",
        ) +
          line +
          "\r\n",
      ),
    ],
    [bad, bytes(intelHeader("Pilot Alpha", "player_2") + line + "\r\n")],
    ["Intel_20261218_100001_90000002.txt", bytes(heading("Pilot Bravo") + line + "\r\n")],
    [
      "Intel_20261218_100002_90000001.txt",
      bytes("  Channel ID: player_1\r\n" + intelHeader("Pilot Alpha", "player_1") + line + "\r\n"),
    ],
    [
      "Intel_20261218_100003_90000001.txt",
      bytes(intelHeader("Pilot Alpha", "\u0007bad") + line + "\r\n"),
    ],
    [
      "Intel_20261218_100004_90000001.txt",
      bytes(intelHeader("Pilot Alpha", "    ") + line + "\r\n"),
    ],
  ]);
  const { scan } = setup(files, ["Intel", "Private"]);
  // The explicitly identified player_2 event is shared across verified labels; player_1 and
  // the name-only source remain separate. The malformed headers publish nothing.
  const output = await scan();
  expect(output).toMatchObject({
    kind: "ok",
    reports: [
      { id: 1, observerIds: [90000001] },
      { id: 2, observerIds: [90000002] },
      { id: 3, observerIds: [90000002] },
      { id: 4, observerIds: [90000002, 90000001] },
      { id: 5, observerIds: [90000002] },
    ],
  });
  expect(JSON.stringify(output)).not.toMatch(
    /Private Speaker|PRIVATE-BODY|Different body|player_[12]|"key"/,
  );
});

it("stops before any file read when permission or the matching file cap fails", async () => {
  const files = new Map(
    Array.from({ length: 17 }, (_, i) => [
      `Intel_20261218_1000${String(i).padStart(2, "0")}_90000001.txt`,
      bytes(heading("Pilot Alpha") + line + "\r\n"),
    ]),
  );
  const { scan, requesting, allowed, listing } = setup(files);
  expect(await scan()).toEqual({ kind: "limit" });
  expect(requesting).not.toHaveBeenCalled();
  allowed.mockResolvedValue(false);
  expect(await scan()).toEqual({ kind: "permission" });
  expect(listing).toHaveBeenCalledOnce();
});

it("does not commit cursor or report if permission is lost, or an authorization change aborts the read", async () => {
  const file = bytes(heading("Pilot Alpha") + line + "\r\n");
  const { scan, requesting, allowed } = setup(new Map([[alpha, file]]));
  allowed.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await scan()).toEqual({ kind: "permission" });
  const abort = new AbortController();
  requesting.mockImplementationOnce(async () => {
    await Promise.resolve();
    abort.abort();
    return file;
  });
  expect(await scan(abort.signal)).toEqual({ kind: "stale" });
  const result = await scan();
  expect(result).toMatchObject({ kind: "ok", reports: [{ id: 1, observerIds: [90000001] }] });
  expect(await scan()).toEqual(result);
});

it("bounds retained stream history and drops expired rows on the next explicit read", async () => {
  let current = now;
  const contents = heading("Pilot Alpha") + (line + "\r\n").repeat(55);
  const { scan } = setup(new Map([[alpha, bytes(contents)]]), ["Intel"], () => current);
  const first = await scan();
  expect(first.kind).toBe("ok");
  if (first.kind === "ok") expect(first.reports).toHaveLength(50);
  expect(await scan()).toEqual(first);
  current += 16 * 60_000;
  expect(await scan()).toEqual({
    kind: "ok",
    reports: [],
    newlyAppendedIds: [],
    lateObserverAppends: [],
  });
});

it("reads only the capped header and latest complete tail of a large eligible file", async () => {
  const file = bytes(heading("Pilot Alpha") + "filler\r\n".repeat(5_000) + line + "\r\n");
  const ranges = vi.spyOn(file, "slice");
  const { scan } = setup(new Map([[alpha, file]]));
  expect(await scan()).toMatchObject({ kind: "ok", reports: [{ observerIds: [90000001] }] });
  expect(ranges.mock.calls.map(([start = 0, end = 0]) => end - start)).toEqual([4_096, 32_768]);
});

it("offers only newly appended event IDs, not baseline, late copies or detected rotation", async () => {
  const row = (count: number) => line.replace("+2", "+" + String(count)) + "\r\n";
  const a = heading("Pilot Alpha");
  const b = heading("Pilot Bravo");
  const baseline = row(2);
  const files = new Map([
    [alpha, bytes(a + baseline)],
    [bravo, bytes(b + baseline)],
  ]);
  const { scan } = setup(files);
  expect(await scan()).toMatchObject({ kind: "ok", newlyAppendedIds: [] });

  const live = row(3);
  files.set(alpha, bytes(a + baseline + live));
  expect(await scan()).toMatchObject({
    kind: "ok",
    newlyAppendedIds: [2],
    reports: [{ id: 1 }, { id: 2, observerIds: [90000001] }],
  });
  files.set(bravo, bytes(b + baseline + live));
  expect(await scan()).toMatchObject({
    kind: "ok",
    newlyAppendedIds: [],
    reports: [{ id: 1 }, { id: 2, observerIds: [90000001, 90000002] }],
  });

  // Simultaneous baseline copy from a newly attached file disqualifies this occurrence.
  const fresh = row(4);
  const rotatedBravo = "Intel_20261218_100002_90000002.txt";
  files.set(alpha, bytes(a + baseline + live + fresh));
  files.set(rotatedBravo, bytes(b + fresh));
  expect(await scan()).toMatchObject({ kind: "ok", newlyAppendedIds: [] });

  files.set(alpha, bytes(a + row(5))); // Observable truncation.
  expect(await scan()).toMatchObject({ kind: "ok", newlyAppendedIds: [] });
  files.set(alpha, bytes(a + row(5) + "filler\r\n".repeat(5_000) + row(6))); // Skipped backlog.
  expect(await scan()).toMatchObject({ kind: "ok", newlyAppendedIds: [] });
});
