import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserLogFolders } from "./browser-log-folder.repository";

// jsdom has no IndexedDB.
const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: (key: string) => Promise.resolve(stored.get(key)),
  del: (key: string) => Promise.resolve(void stored.delete(key)),
  set: (key: string, value: unknown) => Promise.resolve(void stored.set(key, value)),
}));

function utf16Bytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < text.length; i++) {
    view.setUint16(i * 2, text.charCodeAt(i), true);
  }
  return bytes;
}

function byteBlob(bytes: Uint8Array) {
  const slice = vi.fn((start?: number, end?: number) => {
    const part = bytes.slice(start, end);
    return { arrayBuffer: () => Promise.resolve(part.buffer) };
  });
  return { size: bytes.byteLength, slice };
}

function fakeHandle(file: ReturnType<typeof byteBlob> = byteBlob(utf16Bytes("made up"))) {
  return {
    name: "Chatlogs",
    queryPermission: vi.fn(() => Promise.resolve("prompt")),
    requestPermission: vi.fn(() => Promise.resolve("granted")),
    async *keys() {
      yield await Promise.resolve("a.txt");
    },
    getFileHandle: vi.fn(() => Promise.resolve({ getFile: () => Promise.resolve(file) })),
  };
}

describe("BrowserLogFolders", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    stored.clear();
  });

  it("is unsupported without a directory picker", () => {
    expect(new BrowserLogFolders().supported).toBe(false);
  });

  it("remembers the chosen folder and opens decoded UTF-16LE files", async () => {
    const handle = fakeHandle(byteBlob(utf16Bytes("\uFEFFローカル\r\n")));
    vi.stubGlobal("showDirectoryPicker", () => Promise.resolve(handle));
    const folders = new BrowserLogFolders();
    expect(folders.supported).toBe(true);
    await expect(folders.remembered()).resolves.toBeNull();

    await folders.choose();
    const folder = await folders.remembered();

    expect(folder?.name).toBe("Chatlogs");
    await folders.forget();
    await expect(folders.remembered()).resolves.toBeNull();
    await expect(folder?.mayRead()).resolves.toBe(false);
    await expect(folder?.askToRead()).resolves.toBe(true);
    await expect(folder?.fileNames()).resolves.toEqual(["a.txt"]);

    const file = await folder?.open("a.txt");
    expect(handle.getFileHandle).toHaveBeenCalledWith("a.txt");
    expect(file?.size).toBe(14);
    expect(file?.hasPartialChar).toBe(false);
    await expect(file?.readRange()).resolves.toEqual({
      text: "\uFEFFローカル\r\n",
      startOffset: 0,
      nextOffset: 14,
      skippedStart: false,
    });
  });

  it("keeps BOM bytes in offsets and trims incomplete trailing lines when requested", async () => {
    const content = "\uFEFFline1\r\npartial";
    const handle = fakeHandle(byteBlob(utf16Bytes(content)));
    vi.stubGlobal("showDirectoryPicker", () => Promise.resolve(handle));
    const folder = await new BrowserLogFolders().choose();
    const file = await folder?.open("a.txt");

    const first = await file?.readRange({ start: 0, completeLines: true });
    expect(first).toEqual({
      text: "\uFEFFline1\r\n",
      startOffset: 0,
      nextOffset: 16,
      skippedStart: false,
    });

    const rest = await file?.readRange({ start: first?.nextOffset ?? 0, completeLines: false });
    expect(rest).toEqual({
      text: "partial",
      startOffset: 16,
      nextOffset: 30,
      skippedStart: false,
    });

    await expect(
      file?.readRange({ start: first?.nextOffset ?? 0, completeLines: true }),
    ).resolves.toEqual({
      text: "",
      startOffset: 16,
      nextOffset: 16,
      skippedStart: false,
    });
  });

  it("withholds a trailing lone byte until the second byte arrives", async () => {
    const complete = utf16Bytes("ab");
    const withHalfChar = new Uint8Array([...complete, 0x63]);
    const handle = fakeHandle(byteBlob(withHalfChar));
    vi.stubGlobal("showDirectoryPicker", () => Promise.resolve(handle));
    const folder = await new BrowserLogFolders().choose();

    const partial = await folder?.open("a.txt");
    expect(partial?.size).toBe(5);
    expect(partial?.hasPartialChar).toBe(true);
    await expect(partial?.readRange({ start: 0 })).resolves.toEqual({
      text: "ab",
      startOffset: 0,
      nextOffset: 4,
      skippedStart: false,
    });
    await expect(partial?.readRange({ start: 4 })).resolves.toEqual({
      text: "",
      startOffset: 4,
      nextOffset: 4,
      skippedStart: false,
    });

    handle.getFileHandle.mockResolvedValueOnce({
      getFile: () => Promise.resolve(byteBlob(utf16Bytes("abc"))),
    });
    const completed = await folder?.open("a.txt");
    expect(completed?.hasPartialChar).toBe(false);
    await expect(completed?.readRange({ start: 4 })).resolves.toEqual({
      text: "c",
      startOffset: 4,
      nextOffset: 6,
      skippedStart: false,
    });
  });

  it("reads only bounded header and tail slices on large files and handles truncation", async () => {
    const largeBytes = utf16Bytes("x".repeat(50_000) + "\r\nend\r\n");
    const blob = byteBlob(largeBytes);
    const handle = fakeHandle(blob);
    vi.stubGlobal("showDirectoryPicker", () => Promise.resolve(handle));
    const folder = await new BrowserLogFolders().choose();
    const file = await folder?.open("a.txt");

    await file?.readRange({ start: 0, maxBytes: 4096 });
    const tail = await file?.readRange({
      start: 0,
      maxBytes: 32_768,
      fromEnd: true,
      completeLines: true,
    });

    expect(blob.slice.mock.calls).toEqual([
      [0, 4096],
      [largeBytes.byteLength - 32_768, largeBytes.byteLength],
    ]);
    expect(tail?.skippedStart).toBe(true);
    expect(tail?.nextOffset).toBe(largeBytes.byteLength);

    await expect(file?.readRange({ start: largeBytes.byteLength + 100 })).resolves.toEqual({
      text: "",
      startOffset: largeBytes.byteLength,
      nextOffset: largeBytes.byteLength,
      skippedStart: false,
    });

    await expect(file?.readRange({ start: 3 })).rejects.toThrow(RangeError);
  });

  it("gives null when the user closes the picker", async () => {
    vi.stubGlobal("showDirectoryPicker", () =>
      Promise.reject(new DOMException("closed", "AbortError")),
    );

    await expect(new BrowserLogFolders().choose()).resolves.toBeNull();
    expect(stored.size).toBe(0);
  });
});
