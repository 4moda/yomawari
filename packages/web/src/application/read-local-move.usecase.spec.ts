import { describe, expect, it, vi } from "vitest";
import type { LogFile, LogFolder } from "./log-folder.port";
import { readLocalMove, readRosterLocalPositions } from "./read-local-move.usecase";

const name = "Local_20261214_010000_42.txt";
const header = "Channel ID: local\r\nChannel Name: Local\r\n";
const move = "[ 2026.12.14 01:02:03 ] EVE System > Channel changed to Local : Jita\r\n";

function textFile(content: string, hasPartialChar = false): LogFile {
  return {
    size: content.length + (hasPartialChar ? 1 : 0),
    hasPartialChar,
    readRange: vi.fn<LogFile["readRange"]>(
      ({ start = 0, maxBytes, fromEnd = false, completeLines = false } = {}) => {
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
    ),
  };
}

function fixture() {
  const files: Record<string, LogFile> = { [name]: textFile(header + move) };
  let allowed = true;
  const askToRead = vi.fn(() => Promise.resolve(true));
  const open = vi.fn<LogFolder["open"]>((file) => {
    const value = files[file];
    if (value === undefined) throw new Error("missing");
    return Promise.resolve(value);
  });
  const folder: LogFolder = {
    name: "synthetic",
    mayRead: () => Promise.resolve(allowed),
    askToRead,
    fileNames: () => Promise.resolve(Object.keys(files)),
    open,
  };
  return { files, folder, open, askToRead, revoke: () => (allowed = false) };
}

describe("readLocalMove", () => {
  it("reads only the newest candidate even with many older files", async () => {
    const { files, folder, open } = fixture();
    for (let day = 1; day < 14; day++) {
      files[`Local_202612${String(day).padStart(2, "0")}_010000_42.txt`] = textFile(header + move);
    }
    expect((await readLocalMove(folder, 42, () => true)).status).toBe("move");
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(name);
  });

  it("opens only the selected character's candidates and returns only a movement", async () => {
    const { files, folder, open, askToRead } = fixture();
    files["Local_20261214_020000_43.txt"] = textFile(header + move);
    files["Intel_20261214_020000_42.txt"] = textFile(header + move);
    expect(await readLocalMove(folder, 42, () => true)).toEqual({
      status: "move",
      move: { timestamp: "2026-12-14T01:02:03Z", system: "Jita" },
    });
    expect(open).toHaveBeenCalledTimes(1);
    expect(askToRead).not.toHaveBeenCalled();
  });

  it("fails closed for missing, revoked, partial and unrecognized content", async () => {
    const f = fixture();
    f.files[name] = textFile(header + move + "unknown language\n");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    f.files[name] = textFile(header + move.slice(0, -2));
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("missing");
    f.files[name] = textFile(header + move, true);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    f.files[name] = textFile("");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("missing");
    f.revoke();
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("permission");
  });

  it("re-reads after append, truncation and rotation", async () => {
    const f = fixture();
    f.files[name] = textFile(header + move + move.replace("Jita", "Amarr"));
    expect(await readLocalMove(f.folder, 42, () => true)).toMatchObject({
      move: { system: "Amarr" },
    });
    f.files[name] = textFile(header);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    f.files["Local_20261214_020000_42.txt"] = textFile(header + move);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("move");
  });

  it("discards results after the caller's epoch changes", async () => {
    const f = fixture();
    let active = true;
    const folder = {
      ...f.folder,
      fileNames: () => {
        active = false;
        return Promise.resolve([name]);
      },
    };
    expect((await readLocalMove(folder, 42, () => active)).status).toBe("stale");
  });

  it("uses a bounded tail and never sends data over the network", async () => {
    const f = fixture();
    const large = textFile(header + move.repeat(2000));
    f.files[name] = large;
    const readRange = vi.spyOn(large, "readRange");
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("move");
      expect(readRange.mock.calls).toEqual([
        [{ start: 0, maxBytes: 4096 }],
        [{ maxBytes: 65536, fromEnd: true }],
      ]);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it("does not read a tail from a file whose channel ID is not Local", async () => {
    const f = fixture();
    const nonLocal = textFile(header.replace("ID: local", "ID: corp") + move);
    f.files[name] = nonLocal;
    const readRange = vi.spyOn(nonLocal, "readRange");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("missing");
    expect(readRange).toHaveBeenCalledTimes(1);
  });

  it("does not fall back to an old file while a newer header is incomplete", async () => {
    const f = fixture();
    f.files["Local_20261214_020000_42.txt"] = textFile("Channel ID: local\n");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
  });

  it("keeps a verified move across ordinary player chat, including a quoted payload", async () => {
    const f = fixture();
    f.files[name] = textFile(
      header +
        move +
        "[ 2026.12.14 01:02:04 ] Steve Example > Channel changed to Local : Amarr\r\n",
    );
    expect(await readLocalMove(f.folder, 42, () => true)).toMatchObject({
      move: { system: "Jita" },
    });
  });

  it("rejects unknown system rows and ambiguous speakers after a move", async () => {
    const f = fixture();
    for (const speaker of ["EVE System", "System", "CCP Notice"]) {
      f.files[name] = textFile(
        header + move + `[ 2026.12.14 01:02:04 ] ${speaker} > unknown event\r\n`,
      );
      expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    }
  });

  it("recovers in the same file only when a verified movement follows an unrecognized row", async () => {
    const f = fixture();
    const unrecognized = "[ 2026.12.14 01:02:04 ] EVE System > unknown event\r\n";
    const recovered = "[ 2026.12.14 01:02:05 ] EVE System > Channel changed to Local : Amarr\r\n";
    const quoted = "[ 2026.12.14 01:02:05 ] Steve Example > Channel changed to Local : Amarr\r\n";

    // Ordinary chat or a quoted payload after an unrecognized row cannot reestablish a move.
    f.files[name] = textFile(header + move + unrecognized + quoted);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");

    // A partial movement row after an unrecognized row still fails closed.
    f.files[name] = textFile(header + move + unrecognized + recovered.trimEnd());
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");

    // A complete strictly verified movement in the same file restores Local.
    f.files[name] = textFile(header + move + unrecognized + recovered);
    expect(await readLocalMove(f.folder, 42, () => true)).toEqual({
      status: "move",
      move: { timestamp: "2026-12-14T01:02:05Z", system: "Amarr" },
    });

    // Another unrecognized row after recovery invalidates the pending move again.
    f.files[name] = textFile(header + move + unrecognized + recovered + "unknown language\r\n");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");

    // Another character's verified movement never reestablishes this character's move.
    f.files[name] = textFile(header + move + unrecognized);
    f.files["Local_20261214_020000_43.txt"] = textFile(header + recovered);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
  });

  it("rejects equal-time rotation and a tail entirely inside one oversized row", async () => {
    const f = fixture();
    f.files["LOCAL_20261214_010000_42.txt"] = textFile(header + move);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    delete f.files["LOCAL_20261214_010000_42.txt"];
    f.files[name] = textFile(header + move + "x".repeat(70000) + move.trimEnd());
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
  });

  it("falls back when busy chat pushes the last movement outside the bounded tail", async () => {
    const f = fixture();
    f.files[name] = textFile(
      header + move + "[ 2026.12.14 01:02:04 ] Steve Example > hello\r\n".repeat(2000),
    );
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
  });
});

describe("readRosterLocalPositions", () => {
  const now = Date.parse("2026-12-14T01:05:03Z");
  const verified = [{ characterId: 42, characterName: "Alice" }];
  const universe = [{ id: 3, name: "Jita" }];
  const local = (listener: string, rows = move) =>
    textFile(header + " Listener: " + listener + "\r\n\r\n" + rows);

  it("lists once and reads only checked online members' newest Local files", async () => {
    const f = fixture();
    const other = "Local_20261214_010000_43.txt";
    const offline = "Local_20261214_010000_44.txt";
    f.files[name] = local("Alice");
    f.files[other] = local("Bob");
    f.files[offline] = local("Offline");
    const fileNames = vi.fn(() => f.folder.fileNames());
    expect(
      await readRosterLocalPositions(
        { ...f.folder, fileNames },
        [...verified, { characterId: 43, characterName: "Bob" }],
        universe,
        () => true,
        () => now,
      ),
    ).toEqual([
      { characterId: 42, systemId: 3, expiresAt: now + 120_000 },
      { characterId: 43, systemId: 3, expiresAt: now + 120_000 },
    ]);
    expect(fileNames).toHaveBeenCalledOnce();
    expect(f.open.mock.calls).toEqual([[name], [other]]);
  });

  it("rejects missing or mismatched listener, old or future positions, and ambiguous systems", async () => {
    const f = fixture();
    const scan = (time = now, systems = universe) =>
      readRosterLocalPositions(
        f.folder,
        verified,
        systems,
        () => true,
        () => time,
      );
    for (const file of [
      textFile(header + move),
      local("Bob"),
      local("alice"),
      local("Alice\r\n Listener: Alice"),
      local("Alice", move.replace("01:02:03", "00:59:59")),
      local("Alice", move.replace("01:02:03", "01:05:04")),
      local("Alice", move.replace("Jita", "Jitaa")),
    ]) {
      f.files[name] = file;
      expect(await scan()).toEqual([]);
    }
    f.files[name] = local("Alice");
    expect(await scan(now + 120_000)).toEqual([]);
    expect(await scan(now, [...universe, { id: 4, name: "Jita" }])).toEqual([]);
  });

  it("does not open the tail of the wrong listener or retain revoked/cancelled positions", async () => {
    const f = fixture();
    const wrongFile = local("Bob", move.repeat(2000));
    f.files[name] = wrongFile;
    const readRange = vi.spyOn(wrongFile, "readRange");
    expect(
      await readRosterLocalPositions(
        f.folder,
        verified,
        universe,
        () => true,
        () => now,
      ),
    ).toEqual([]);
    expect(readRange.mock.calls).toEqual([[{ start: 0, maxBytes: 4096 }]]);
    f.files[name] = local("Alice");
    let active = true;
    const open = async (filename: string) => {
      const value = await f.open(filename);
      active = false;
      return value;
    };
    expect(
      await readRosterLocalPositions(
        { ...f.folder, open },
        verified,
        universe,
        () => active,
        () => now,
      ),
    ).toEqual([]);
    f.revoke();
    expect(
      await readRosterLocalPositions(
        f.folder,
        verified,
        universe,
        () => true,
        () => now,
      ),
    ).toEqual([]);
  });
});
