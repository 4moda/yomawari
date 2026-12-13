// The sending itself is tested with the use case (send-intel-logs.usecase.spec.ts).
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { IngestApi } from "../../application/ingest-api.port";
import type { LogFolder, LogFolders } from "../../application/log-folder.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { IntelLogsProvider, useIntelLogs, useIntelLogsFor } from "./intel-logs.provider";
import { SettingsApiProvider } from "./settings-api.provider";

const settings: SettingsApi = {
  get: () =>
    Promise.resolve({
      kind: "ok",
      value: { intelChannels: ["North Intel"], watchRange: 2, locale: "en", reportMinutes: 10 },
    }),
  update: (next) => Promise.resolve({ kind: "ok", value: next }),
};
const api: IngestApi = {
  post: () => Promise.resolve({ kind: "error", code: "internal" }),
};

function fakeFolder(granted: boolean) {
  return {
    name: "Chatlogs",
    mayRead: () => Promise.resolve(granted),
    askToRead: () => Promise.resolve(true),
    fileNames: vi.fn<LogFolder["fileNames"]>(() => Promise.resolve([])),
    read: () => Promise.reject(new Error("no files")),
  };
}

function setUp(folders: LogFolders, characterId: number | null = 91000001) {
  const ticks = new Set<() => void>();
  const timer = {
    start: (tick: () => void) => {
      ticks.add(tick);
      return () => void ticks.delete(tick);
    },
  };
  const rendered = renderHook(
    (id: number | null) => {
      useIntelLogsFor(id);
      return useIntelLogs();
    },
    {
      initialProps: characterId,
      wrapper: ({ children }: { children: ReactNode }) => (
        <SettingsApiProvider api={settings}>
          <IntelLogsProvider folders={folders} api={api} timer={timer}>
            {children}
          </IntelLogsProvider>
        </SettingsApiProvider>
      ),
    },
  );
  return { ...rendered, ticks };
}

const remembering = (folder: LogFolder | null): LogFolders => ({
  supported: true,
  remembered: () => Promise.resolve(folder),
  choose: () => Promise.resolve(folder),
});

describe("IntelLogsProvider", () => {
  it("resumes a readable folder at once, at each tick, and stops at log out", async () => {
    const folder = fakeFolder(true);
    const { result, ticks, rerender } = setUp(remembering(folder));
    await act(async () => {});

    expect(result.current.needsPermission).toBe(false);
    expect(result.current.report).toEqual({ watching: [], sent: 0, problem: null });
    expect(folder.fileNames).toHaveBeenCalledTimes(1);
    await act(async () => {
      ticks.forEach((tick) => {
        tick();
      });
      await Promise.resolve();
    });
    expect(folder.fileNames).toHaveBeenCalledTimes(2);

    rerender(null);
    await act(async () => {});
    expect(ticks.size).toBe(0);
    expect(result.current.report).toBeNull();
  });

  it("reads nothing until the user allows it again", async () => {
    const folder = fakeFolder(false);
    const { result, ticks } = setUp(remembering(folder));
    await act(async () => {});

    expect(result.current.needsPermission).toBe(true);
    await expect(result.current.channelNames()).resolves.toBeNull();
    expect(ticks.size).toBe(0);
    expect(folder.fileNames).not.toHaveBeenCalled();

    await act(() => result.current.allowReading());

    expect(result.current.needsPermission).toBe(false);
    expect(ticks.size).toBe(1);
  });

  it("starts with the folder the user chooses, and reads nothing while logged out", async () => {
    const folder = fakeFolder(true);
    const folders = { ...remembering(folder), remembered: () => Promise.resolve(null) };
    const { result, ticks } = setUp(folders, null);
    await act(async () => {});
    expect(result.current.folder).toBeNull();

    await act(() => result.current.chooseFolder());

    expect(result.current.folder).toBe(folder);
    await expect(result.current.channelNames()).resolves.toEqual([]);
    expect(ticks.size).toBe(0);
  });

  it("asks an unsupported browser for nothing", async () => {
    const remembered = vi.fn(() => Promise.resolve(null));
    const { result } = setUp({ ...remembering(null), supported: false, remembered });
    await act(async () => {});

    expect(result.current.supported).toBe(false);
    expect(remembered).not.toHaveBeenCalled();
  });
});
