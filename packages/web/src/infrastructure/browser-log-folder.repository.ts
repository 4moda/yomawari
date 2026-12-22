import { del, get, set } from "idb-keyval";
import type { LogFile, LogFolder, LogFolders } from "../application/log-folder.port";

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

/** Decodes a part of a UTF-16LE log; byte order marks are kept so each code unit stays 2 bytes. */
function decodeLog(bytes: ArrayBuffer): string {
  return new TextDecoder("utf-16le", { ignoreBOM: true }).decode(bytes);
}

function toLogFile(file: Blob): LogFile {
  const hasPartialChar = file.size % 2 !== 0;
  const alignedEnd = file.size - (file.size % 2);
  return {
    size: file.size,
    hasPartialChar,
    async readRange(range = {}) {
      const { start = 0, maxBytes, fromEnd = false, completeLines = false } = range;
      if (!Number.isSafeInteger(start) || start < 0 || start % 2 !== 0) {
        throw new RangeError(
          `Log read offset must be a non-negative even byte offset: ${String(start)}`,
        );
      }
      const lower = Math.min(start, alignedEnd);
      const limit = maxBytes === undefined ? undefined : Math.max(0, Math.floor(maxBytes)) & ~1;
      const startOffset =
        fromEnd && limit !== undefined ? Math.max(lower, alignedEnd - limit) : lower;
      const endOffset =
        !fromEnd && limit !== undefined ? Math.min(alignedEnd, startOffset + limit) : alignedEnd;
      const skippedStart = startOffset > lower;
      if (endOffset <= startOffset) {
        return { text: "", startOffset, nextOffset: startOffset, skippedStart };
      }
      const decoded = decodeLog(await file.slice(startOffset, endOffset).arrayBuffer());
      const taken = completeLines ? decoded.lastIndexOf("\n") + 1 : decoded.length;
      return {
        text: decoded.slice(0, taken),
        startOffset,
        nextOffset: startOffset + taken * 2,
        skippedStart,
      };
    },
  };
}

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
    open: async (fileName) => toLogFile(await (await handle.getFileHandle(fileName)).getFile()),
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

  forget(): Promise<void> {
    return del(HANDLE_KEY);
  }
}
