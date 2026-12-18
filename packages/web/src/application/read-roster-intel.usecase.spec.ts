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

function setup(files: Map<string, Blob>) {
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
  const reader = new ReadRosterIntel(folder, new IntelInterpreter(dictionary), () => now);
  const scan = (signal = new AbortController().signal) =>
    reader.scan(checked, ["Intel"], 15, signal);
  return { requesting, allowed, listing, scan };
}

it("filters before opening and returns independently attributed observations with incremental cursors", async () => {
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
  const { scan, requesting, listing } = setup(files);
  const first = await scan();
  expect(first).toEqual({
    kind: "ok",
    reports: [90000001, 90000002].map((observerId) => ({
      observerId,
      systemId: 30000142,
      status: "sighting",
      count: 2,
      observedAt: "2026-12-18T10:04:20Z",
    })),
  });
  expect(listing).toHaveBeenCalledOnce();
  expect(requesting.mock.calls.map(([name]) => name)).toEqual([alpha, bravo, bad]);
  expect(ranges).toHaveBeenCalledOnce();
  expect(await scan()).toEqual({ kind: "ok", reports: [] });
  files.set(alpha, bytes(a + later));
  expect(await scan()).toEqual({ kind: "ok", reports: [] });
  files.set(alpha, bytes(a + later + "\r\n"));
  expect(await scan()).toEqual({
    kind: "ok",
    reports: [
      {
        observerId: 90000001,
        systemId: 30000142,
        status: "clear",
        count: null,
        observedAt: "2026-12-18T10:04:21Z",
      },
    ],
  });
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
  expect(await scan()).toMatchObject({ kind: "ok", reports: [{ observerId: 90000001 }] });
  expect(await scan()).toEqual({ kind: "ok", reports: [] });
});

it("reads only the capped header and latest complete tail of a large eligible file", async () => {
  const file = bytes(heading("Pilot Alpha") + "filler\r\n".repeat(5_000) + line + "\r\n");
  const ranges = vi.spyOn(file, "slice");
  const { scan } = setup(new Map([[alpha, file]]));
  expect(await scan()).toMatchObject({ kind: "ok", reports: [{ observerId: 90000001 }] });
  expect(ranges.mock.calls.map(([start = 0, end = 0]) => end - start)).toEqual([4_096, 32_768]);
});
