import type { AuthMeResponse, AuthSession } from "@yomawari/shared/auth";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import { useRosterFeedLifetime } from "./use-roster-feed-lifetime.hook";

function fixture(expiryOffset = 120_000) {
  const now = Date.now();
  const session: AuthSession = {
    characterId: 90000001,
    characterName: "Synthetic A",
    scopes: [],
    createdAt: new Date(now - 4000).toISOString(),
    expiresAt: new Date(now + expiryOffset).toISOString(),
  };
  const value: AuthMeResponse = {
    session,
    loginAvailable: true,
    rosterAvailable: true,
    staticUniverseMapAvailable: true,
    onlineRosterLocationsAvailable: true,
    latestSnapshotAvailable: true,
    selectionGeneration: 2,
  };
  const api = {
    me: vi.fn<AuthApi["me"]>().mockResolvedValue({ kind: "ok", value }),
    logout: vi.fn(),
  };
  let openerVisible = false;
  let ownVisible = true;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    openerVisible ? "visible" : "hidden",
  );
  const ownDocument = document.implementation.createHTMLDocument("");
  vi.spyOn(ownDocument, "visibilityState", "get").mockImplementation(() =>
    ownVisible ? "visible" : "hidden",
  );
  const own = Object.assign(new EventTarget(), {
    document: ownDocument,
    closed: false,
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
  }) as unknown as Window;
  const close = vi.fn();
  const visibility = (target: "opener" | "own", visible: boolean) => {
    if (target === "own") ownVisible = visible;
    else openerVisible = visible;
    const changed = target === "own" ? ownDocument : document;
    changed.dispatchEvent(new Event("visibilitychange"));
  };
  return { session, value, own, close, visibility, api };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("reads with a visible popup despite a hidden opener; hiding both aborts pending proof", async () => {
  const { api, session, own, close, visibility, value } = fixture();
  const { result } = renderHook(() => useRosterFeedLifetime(api, session, 2, own, close, false));
  await act(async () => {});
  expect(result.current.verified).toBe(true);
  expect(api.me).toHaveBeenCalledOnce();
  expect(result.current.mayPublish()).toBe(true);

  let done: (answer: Awaited<ReturnType<AuthApi["me"]>>) => void = () => {};
  api.me.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  act(() => {
    visibility("own", true);
  });
  const signal = api.me.mock.lastCall?.[0];
  act(() => {
    visibility("own", false);
  });
  expect(signal?.aborted).toBe(true);
  expect(result.current.verified).toBe(false);
  expect(result.current.mayPublish()).toBe(false);
  await act(async () => {
    done({ kind: "ok", value });
    await Promise.resolve();
  });
  expect(result.current.verified).toBe(false);
  expect(api.me).toHaveBeenCalledTimes(2);
  expect(close).not.toHaveBeenCalled();
});

it("scrubs a same-cookie replacement or changed generation on detached verification", async () => {
  const { api, session, own, close, visibility, value } = fixture();
  const { result } = renderHook(() => useRosterFeedLifetime(api, session, 2, own, close, false));
  await act(async () => {});
  expect(result.current.verified).toBe(true);
  api.me.mockResolvedValueOnce({
    kind: "ok",
    value: { ...value, session: { ...session, createdAt: new Date().toISOString() } },
  });
  await act(async () => {
    visibility("own", true);
    await Promise.resolve();
  });
  expect(result.current.verified).toBe(false);
  expect(close).toHaveBeenCalledOnce();
});

it("expires and closes in the popup even if its opener stays hidden", async () => {
  vi.useFakeTimers();
  const { api, session, own, close } = fixture(1000);
  const { result } = renderHook(() => useRosterFeedLifetime(api, session, 2, own, close, false));
  await act(async () => {});
  expect(result.current.verified).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(result.current.verified).toBe(false);
  expect(result.current.mayPublish()).toBe(false);
  expect(api.me).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
