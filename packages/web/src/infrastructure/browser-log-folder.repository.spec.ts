import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserLogFolders } from "./browser-log-folder.repository";

// jsdom has no IndexedDB.
const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: (key: string) => Promise.resolve(stored.get(key)),
  set: (key: string, value: unknown) => Promise.resolve(void stored.set(key, value)),
}));

function fakeHandle() {
  return {
    name: "Chatlogs",
    queryPermission: vi.fn(() => Promise.resolve("prompt")),
    requestPermission: vi.fn(() => Promise.resolve("granted")),
    async *keys() {
      yield await Promise.resolve("a.txt");
    },
    getFileHandle: vi.fn(() =>
      Promise.resolve({ getFile: () => Promise.resolve(new Blob(["made up"])) }),
    ),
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

  it("remembers the chosen folder and reads it", async () => {
    const handle = fakeHandle();
    vi.stubGlobal("showDirectoryPicker", () => Promise.resolve(handle));
    const folders = new BrowserLogFolders();
    expect(folders.supported).toBe(true);
    await expect(folders.remembered()).resolves.toBeNull();

    await folders.choose();
    const folder = await folders.remembered();

    expect(folder?.name).toBe("Chatlogs");
    await expect(folder?.mayRead()).resolves.toBe(false);
    await expect(folder?.askToRead()).resolves.toBe(true);
    await expect(folder?.fileNames()).resolves.toEqual(["a.txt"]);
    await expect(folder?.read("a.txt")).resolves.toBeInstanceOf(Blob);
    expect(handle.getFileHandle).toHaveBeenCalledWith("a.txt");
  });

  it("gives null when the user closes the picker", async () => {
    vi.stubGlobal("showDirectoryPicker", () =>
      Promise.reject(new DOMException("closed", "AbortError")),
    );

    await expect(new BrowserLogFolders().choose()).resolves.toBeNull();
    expect(stored.size).toBe(0);
  });
});
