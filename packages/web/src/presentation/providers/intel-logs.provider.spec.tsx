// The sending itself is tested with the use case (send-intel-logs.usecase.spec.ts).
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestApi } from "../../application/ingest-api.port";
import type { LogFolder, LogFolders } from "../../application/log-folder.port";
import type { SettingsApi } from "../../application/settings-api.port";
import type { AuthApi } from "../../application/auth-api.port";
import { AuthApiProvider } from "./auth-api.provider";
import { IntelLogsProvider, useIntelLogs } from "./intel-logs.provider";
import { SettingsApiProvider } from "./settings-api.provider";
import type { Analytics } from "../../application/analytics.port";
import { AnalyticsProvider } from "./analytics.provider";

const settings: SettingsApi = {
  get: () =>
    Promise.resolve({
      kind: "ok",
      value: {
        intelChannels: ["North Intel"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    }),
  update: (_characterId, next) => Promise.resolve({ kind: "ok", value: next }),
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
    open: vi.fn<LogFolder["open"]>(() => Promise.reject(new Error("being written"))),
  };
}

/** A log file of a session started just now. */
function recentFile() {
  const now = new Date().toISOString().slice(0, 19).replaceAll(/[-:]/g, "").replace("T", "_");
  return `North_Intel_${now}_91000001.txt`;
}

const count = vi.fn();
const countProblem = vi.fn();
const analytics: Analytics = {
  choice: () => "allowed",
  choose: () => undefined,
  forget: () => undefined,
  count,
  countProblem,
  configure: () => undefined,
  subscribe: () => () => undefined,
};
beforeEach(() => {
  count.mockClear();
  countProblem.mockClear();
});

function setUp(folders: LogFolders, characterId: number | null = 91000001, rosterPreview = false) {
  const ticks = new Set<() => void>();
  const timer = {
    start: (tick: () => void) => {
      ticks.add(tick);
      return () => void ticks.delete(tick);
    },
  };
  const auth = (id: number | null): AuthApi => ({
    me: () =>
      Promise.resolve({
        kind: "ok",
        value: {
          loginAvailable: true,
          ...(rosterPreview
            ? {
                rosterAvailable: true as const,
                selectionGeneration: 0,
                browserIntelAvailable: true as const,
              }
            : {}),
          session:
            id === null
              ? null
              : {
                  characterId: id,
                  characterName: "Test Pilot",
                  scopes: [],
                  createdAt: "2026-12-08T12:00:00.000Z",
                  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
                },
        },
      }),
    logout: () => Promise.resolve({ kind: "ok", value: undefined }),
  });
  let authApi = auth(characterId);
  const rendered = renderHook(useIntelLogs, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AnalyticsProvider analytics={analytics}>
        <AuthApiProvider api={authApi}>
          <SettingsApiProvider api={settings}>
            <IntelLogsProvider folders={folders} api={api} timer={timer}>
              {children}
            </IntelLogsProvider>
          </SettingsApiProvider>
        </AuthApiProvider>
      </AnalyticsProvider>
    ),
  });
  return {
    ...rendered,
    ticks,
    rerender: (id: number | null) => {
      authApi = auth(id);
      rendered.rerender();
    },
  };
}

const remembering = (folder: LogFolder | null): LogFolders => ({
  supported: true,
  remembered: () => Promise.resolve(folder),
  choose: () => Promise.resolve(folder),
  forget: () => Promise.resolve(),
});

describe("IntelLogsProvider", () => {
  it("exposes the granted folder without starting a legacy reader in the roster preview", async () => {
    const folder = fakeFolder(true);
    const { result, ticks } = setUp(remembering(folder), 91000001, true);
    await act(async () => {});
    expect(result.current.folder).toBe(folder);
    expect(result.current.needsPermission).toBe(false);
    expect(result.current.report).toBeNull();
    expect(folder.fileNames).not.toHaveBeenCalled();
    expect(folder.open).not.toHaveBeenCalled();
    expect(ticks.size).toBe(0);
  });

  it("resumes a readable folder at once, at each tick, and stops at log out", async () => {
    const folder = fakeFolder(true);
    folder.fileNames.mockResolvedValue([recentFile()]);
    const { result, ticks, rerender } = setUp(remembering(folder));
    await act(async () => {});

    expect(result.current.needsPermission).toBe(false);
    expect(result.current.report).toEqual({ watching: [], sent: 0, problem: null });
    expect(folder.open).toHaveBeenCalledTimes(1);
    await act(async () => {
      ticks.forEach((tick) => {
        tick();
      });
      await Promise.resolve();
    });
    expect(folder.open).toHaveBeenCalledTimes(2);
    expect(result.current.report?.problem).toBe("read");
    expect(countProblem).toHaveBeenCalledExactlyOnceWith("chat_logs_read");
    expect(count).not.toHaveBeenCalled();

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

  it("stops reading on logout and starts a fresh watcher for another account", async () => {
    const folder = fakeFolder(true);
    folder.fileNames.mockResolvedValue([recentFile()]);
    const { ticks, rerender } = setUp(remembering(folder));
    await act(async () => {});
    expect(ticks.size).toBe(1);

    rerender(null);
    await act(async () => {});
    expect(ticks.size).toBe(0);
    const readsAtLogout = folder.open.mock.calls.length;
    act(() => {
      ticks.forEach((tick) => {
        tick();
      });
    });
    expect(folder.open).toHaveBeenCalledTimes(readsAtLogout);

    rerender(91000002);
    await act(async () => {});
    expect(ticks.size).toBe(1);
  });

  it("offers to allow again when the permission is taken back", async () => {
    const folder = fakeFolder(true);
    folder.fileNames.mockResolvedValue([recentFile()]);
    folder.mayRead = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const { result, ticks } = setUp(remembering(folder));
    await act(async () => {});

    expect(result.current.needsPermission).toBe(true);
    expect(result.current.report).toBeNull();
    expect(ticks.size).toBe(0);
  });

  it("starts with the folder the user chooses, and reads nothing while logged out", async () => {
    const folder = fakeFolder(true);
    const folders = { ...remembering(folder), remembered: () => Promise.resolve(null) };
    const { result, ticks } = setUp(folders, null);
    await act(async () => {});
    expect(result.current.folder).toBeNull();

    await act(() => result.current.chooseFolder());

    expect(result.current.folder).toBe(folder);
    expect(count).toHaveBeenCalledExactlyOnceWith("connect_chat_logs");
    await expect(result.current.channelNames()).resolves.toEqual([]);
    expect(ticks.size).toBe(0);
  });

  it("counts a browser that cannot open folders, once someone is logged in", async () => {
    const { rerender } = setUp({ ...remembering(null), supported: false }, null);
    await act(async () => {});
    expect(countProblem).not.toHaveBeenCalled();
    rerender(91000001);
    await act(async () => {});
    expect(countProblem).toHaveBeenCalledExactlyOnceWith("unsupported_browser");
  });

  it("stops reading a folder that it forgets", async () => {
    const forget = vi.fn(() => Promise.resolve());
    const { result, ticks } = setUp({ ...remembering(fakeFolder(true)), forget });
    await act(async () => {});
    expect(ticks.size).toBe(1);

    await act(() => result.current.forgetFolder());

    expect(forget).toHaveBeenCalledOnce();
    expect(result.current.folder).toBeNull();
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
