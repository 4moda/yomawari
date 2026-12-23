import { act, renderHook } from "@testing-library/react";
import type { AuthSession } from "@yomawari/shared/auth";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { useRosterIntelAuthorization } from "./use-roster-intel-authorization.hook";

const A: AuthSession = {
  characterId: 101,
  characterName: "A",
  scopes: [],
  createdAt: "2026-12-18T00:00:00.000Z",
  expiresAt: "2027-01-18T00:00:00.000Z",
};
const B: AuthSession = { ...A, characterId: 102, characterName: "B" };
const chars = [
  { characterId: 101, characterName: "A" },
  { characterId: 102, characterName: "B" },
];
const authorized = {
  members: chars,
  channels: ["Verified Intel"],
  minutes: 15,
  alertJumps: 5,
  alertSound: false,
};
const meValue = (session: AuthSession) => ({
  kind: "ok" as const,
  value: { loginAvailable: true, browserIntelAvailable: true as const, session },
});

function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(A.createdAt));
  const shown = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const me = vi.fn<AuthApi["me"]>().mockResolvedValue(meValue(A));
  const roster = vi.fn<NonNullable<AuthApi["roster"]>>().mockResolvedValue({
    kind: "ok",
    value: { activeCharacterId: A.characterId, characters: chars },
  });
  const get = vi.fn<SettingsApi["get"]>().mockResolvedValue({
    kind: "ok",
    value: {
      intelChannels: authorized.channels,
      reportMinutes: 15,
      locale: "en",
      watchRange: 2,
      alertJumps: 5,
      alertSound: false,
      theme: "dark",
    },
  });
  const api: AuthApi = { me, roster, logout: vi.fn() };
  const settings: SettingsApi = { get, update: vi.fn() };
  const hook = renderHook(
    ({ session, suspended }) => useRosterIntelAuthorization(api, settings, session, suspended),
    {
      initialProps: { session: A, suspended: false },
    },
  );
  const visibility = async (value: DocumentVisibilityState) => {
    shown.mockReturnValue(value);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
  };
  return { hook, me, roster, get, visibility };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("browser account proof for Intel reading", () => {
  it("keeps the same roster across actor changes, then verifies with the returned route actor", async () => {
    const { hook, me, roster, get } = setup();
    await act(async () => {});
    expect(hook.result.current).toEqual(authorized);
    expect(get).toHaveBeenCalledExactlyOnceWith(101);
    hook.rerender({ session: B, suspended: false });
    expect(hook.result.current).toEqual(authorized);
    expect(me).toHaveBeenCalledOnce();
    me.mockResolvedValue(meValue(B));
    roster.mockResolvedValue({
      kind: "ok",
      value: { activeCharacterId: B.characterId, characters: chars },
    });
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(get).toHaveBeenLastCalledWith(102);
    expect(hook.result.current).toEqual(authorized);
    hook.rerender({ session: B, suspended: true });
    expect(hook.result.current).toBe("checking");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(me).toHaveBeenCalledTimes(2);
  });

  it("cannot publish a late authorization reply after hiding the page", async () => {
    const { hook, me, roster, visibility } = setup();
    let finish = () => {};
    me.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve(meValue(A));
          };
        }),
    );
    await act(async () => {});
    expect(me).toHaveBeenCalledOnce();
    const request = me.mock.calls[0]?.[0];
    await visibility("hidden");
    expect(request?.aborted).toBe(true);
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(roster).not.toHaveBeenCalled();
    expect(hook.result.current).toBe("checking");
  });

  it("discards hidden proof and never trusts another browser session on return", async () => {
    const { hook, me, get, visibility } = setup();
    await act(async () => {});
    expect(hook.result.current).toEqual(authorized);
    await visibility("hidden");
    expect(hook.result.current).toBe("checking");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(me).toHaveBeenCalledOnce();
    me.mockResolvedValue(meValue({ ...B, expiresAt: "2027-01-19T00:00:00.000Z" }));
    await visibility("visible");
    expect(hook.result.current).toBe("unavailable");
    expect(get).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(me).toHaveBeenCalledTimes(2);
  });
});
