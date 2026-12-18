// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { LogFolder } from "./log-folder.port";
import { readLocalMove, readRosterLocalPositions } from "./read-local-move.usecase";

const name = "Local_20261214_010000_42.txt";
const header = "Channel ID: local\r\nChannel Name: Local\r\n";
const move = "[ 2026.12.14 01:02:03 ] EVE System > Channel changed to Local : Jita\r\n";
const blob = (s: string) => new Blob([Buffer.from(s, "utf16le")]);

function fixture() {
  const files: Record<string, Blob> = { [name]: blob(header + move) };
  let allowed = true;
  const askToRead = vi.fn(() => Promise.resolve(true));
  const read = vi.fn<LogFolder["read"]>((file) => {
    const value = files[file];
    if (value === undefined) throw new Error("missing");
    return Promise.resolve(value);
  });
  const folder: LogFolder = {
    name: "synthetic",
    mayRead: () => Promise.resolve(allowed),
    askToRead,
    fileNames: () => Promise.resolve(Object.keys(files)),
    read,
  };
  return { files, folder, read, askToRead, revoke: () => (allowed = false) };
}

describe("readLocalMove", () => {
  it("reads only the newest candidate even with many older files", async () => {
    const { files, folder, read } = fixture();
    for (let day = 1; day < 14; day++) {
      files[`Local_202612${String(day).padStart(2, "0")}_010000_42.txt`] = blob(header + move);
    }
    expect((await readLocalMove(folder, 42, () => true)).status).toBe("move");
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(name);
  });

  it("opens only the selected character's candidates and returns only a movement", async () => {
    const { files, folder, read, askToRead } = fixture();
    files["Local_20261214_020000_43.txt"] = blob(header + move);
    files["Intel_20261214_020000_42.txt"] = blob(header + move);
    expect(await readLocalMove(folder, 42, () => true)).toEqual({
      status: "move",
      move: { timestamp: "2026-12-14T01:02:03Z", system: "Jita" },
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(askToRead).not.toHaveBeenCalled();
  });

  it("fails closed for missing, revoked, partial and unrecognized content", async () => {
    const f = fixture();
    f.files[name] = blob(header + move + "unknown language\n");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    f.files[name] = blob(header + move.slice(0, -2));
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("missing");
    f.files[name] = new Blob([Buffer.from(header + move, "utf16le"), new Uint8Array([1])]);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    f.files[name] = blob("");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("missing");
    f.revoke();
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("permission");
  });

  it("re-reads after append, truncation and rotation", async () => {
    const f = fixture();
    f.files[name] = blob(header + move + move.replace("Jita", "Amarr"));
    expect(await readLocalMove(f.folder, 42, () => true)).toMatchObject({
      move: { system: "Amarr" },
    });
    f.files[name] = blob(header);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    f.files["Local_20261214_020000_42.txt"] = blob(header + move);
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
    f.files[name] = blob(header + move.repeat(2000));
    const slice = vi.spyOn(f.files[name], "slice");
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("move");
      expect(slice.mock.calls).toEqual([
        [0, 4096],
        [f.files[name].size - 65536, f.files[name].size],
      ]);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it("does not read a tail from a file whose channel ID is not Local", async () => {
    const f = fixture();
    f.files[name] = blob(header.replace("ID: local", "ID: corp") + move);
    const slice = vi.spyOn(f.files[name], "slice");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("missing");
    expect(slice).toHaveBeenCalledTimes(1);
  });

  it("does not fall back to an old file while a newer header is incomplete", async () => {
    const f = fixture();
    f.files["Local_20261214_020000_42.txt"] = blob("Channel ID: local\n");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
  });
  it("keeps a verified move across ordinary player chat, including a quoted payload", async () => {
    const f = fixture();
    f.files[name] = blob(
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
      f.files[name] = blob(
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
    f.files[name] = blob(header + move + unrecognized + quoted);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");

    // A partial movement row after an unrecognized row still fails closed.
    f.files[name] = blob(header + move + unrecognized + recovered.trimEnd());
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");

    // A complete strictly verified movement in the same file restores Local.
    f.files[name] = blob(header + move + unrecognized + recovered);
    expect(await readLocalMove(f.folder, 42, () => true)).toEqual({
      status: "move",
      move: { timestamp: "2026-12-14T01:02:05Z", system: "Amarr" },
    });

    // Another unrecognized row after recovery invalidates the pending move again.
    f.files[name] = blob(header + move + unrecognized + recovered + "unknown language\r\n");
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");

    // Another character's verified movement never reestablishes this character's move.
    f.files[name] = blob(header + move + unrecognized);
    f.files["Local_20261214_020000_43.txt"] = blob(header + recovered);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
  });

  it("rejects equal-time rotation and a tail entirely inside one oversized row", async () => {
    const f = fixture();
    f.files["LOCAL_20261214_010000_42.txt"] = blob(header + move);
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
    delete f.files["LOCAL_20261214_010000_42.txt"];
    f.files[name] = blob(header + move + "x".repeat(40000) + move.trimEnd());
    expect((await readLocalMove(f.folder, 42, () => true)).status).toBe("unrecognized");
  });

  it("falls back when busy chat pushes the last movement outside the bounded tail", async () => {
    const f = fixture();
    f.files[name] = blob(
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
    blob(header + " Listener: " + listener + "\r\n\r\n" + rows);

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
    expect(f.read.mock.calls).toEqual([[name], [other]]);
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
      blob(header + move),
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
    const slice = vi.spyOn(wrongFile, "slice");
    expect(
      await readRosterLocalPositions(
        f.folder,
        verified,
        universe,
        () => true,
        () => now,
      ),
    ).toEqual([]);
    expect(slice.mock.calls).toEqual([[0, 4096]]);
    f.files[name] = local("Alice");
    let active = true;
    const read = async (filename: string) => {
      const value = await f.read(filename);
      active = false;
      return value;
    };
    expect(
      await readRosterLocalPositions(
        { ...f.folder, read },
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
