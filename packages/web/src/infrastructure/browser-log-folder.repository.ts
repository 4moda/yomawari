import { get, set } from "idb-keyval";
import type { LogFolder, LogFolders } from "../application/log-folder.port";

const HANDLE_KEY = "yomawari.chatLogFolder";
const READ = { mode: "read" } as const;

/** The parts of the File System Access API used here (TypeScript's DOM types lack some). */
interface DirectoryHandle {
  readonly name: string;
  queryPermission(descriptor: typeof READ): Promise<PermissionState>;
  requestPermission(descriptor: typeof READ): Promise<PermissionState>;
  keys(): AsyncIterable<string>;
  getFileHandle(name: string): Promise<{ getFile(): Promise<Blob> }>;
}

type PickerWindow = Window & {
  showDirectoryPicker?: (options: {
    id: string;
    mode: "read";
    startIn: "documents";
  }) => Promise<DirectoryHandle>;
};

function toLogFolder(handle: DirectoryHandle): LogFolder {
  return {
    name: handle.name,
    mayRead: async () => (await handle.queryPermission(READ)) === "granted",
    askToRead: async () => (await handle.requestPermission(READ)) === "granted",
    fileNames: async () => {
      const names: string[] = [];
      for await (const name of handle.keys()) names.push(name);
      return names;
    },
    read: async (fileName) => (await handle.getFileHandle(fileName)).getFile(),
  };
}

/** The log folder of the File System Access API, its handle kept in IndexedDB. */
export class BrowserLogFolders implements LogFolders {
  readonly supported = "showDirectoryPicker" in window;

  async remembered(): Promise<LogFolder | null> {
    const handle = await get<DirectoryHandle>(HANDLE_KEY);
    return handle === undefined ? null : toLogFolder(handle);
  }

  async choose(): Promise<LogFolder | null> {
    let handle: DirectoryHandle | undefined;
    try {
      handle = await (window as PickerWindow).showDirectoryPicker?.({
        id: "chatlogs",
        mode: "read",
        startIn: "documents",
      });
    } catch (error) {
      // The user closed the picker.
      if (error instanceof DOMException && error.name === "AbortError") return null;
      throw error;
    }
    if (handle === undefined) return null;
    await set(HANDLE_KEY, handle);
    return toLogFolder(handle);
  }
}
