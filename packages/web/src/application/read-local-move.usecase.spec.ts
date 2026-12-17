// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { LogFolder } from "./log-folder.port";
import { readLocalMove } from "./read-local-move.usecase";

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
