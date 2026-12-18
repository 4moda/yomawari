import { act, renderHook } from "@testing-library/react";
import type { AuthSession } from "@yomawari/shared/auth";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import { AUTO_ANSIBLEX_TRIGGER_MS, useAutoAnsiblex } from "./use-auto-ansiblex.hook";

const createdAt = "2026-12-18T00:00:00.000Z";
const expiresAt = "2027-01-18T00:00:00.000Z";
const A: AuthSession = { characterId: 101, characterName: "A", scopes: [], createdAt, expiresAt };
const B: AuthSession = { ...A, characterId: 102, characterName: "B" };
const saved = {
  characters: [
    {
      characterId: 102,
      characterName: "B",
      scopeAvailable: true,
      lastVerified: { at: createdAt, bridgeCount: 0 },
    },
  ],
};

function setup(initial: AuthSession | null = A) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(createdAt));
  const viewer = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const status = vi
    .fn<NonNullable<AuthApi["autoAnsiblexStatus"]>>()
    .mockResolvedValue({ kind: "ok", value: saved });
  const trigger = vi
    .fn<NonNullable<AuthApi["triggerAutoAnsiblex"]>>()
    .mockResolvedValue({ kind: "ok", value: undefined });
  const me = vi.fn<AuthApi["me"]>().mockResolvedValue({
    kind: "ok",
    value: { loginAvailable: true, autoAnsiblexAvailable: true, session: B },
  });
  const api: AuthApi = {
    me,
    logout: vi.fn(),
    autoAnsiblexStatus: status,
    triggerAutoAnsiblex: trigger,
  };
  const hook = renderHook(({ session }) => useAutoAnsiblex(api, session), {
    initialProps: { session: initial },
  });
  const visibility = async (value: DocumentVisibilityState) => {
    viewer.mockReturnValue(value);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
  };
  return { hook, status, trigger, me, visibility };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("browser account Ansiblex heartbeat", () => {
  it("checks exact saved zero, triggers once without actor dependence, and pauses while hidden", async () => {
    const { hook, trigger, status, visibility } = setup();
    await act(async () => {});
    expect(hook.result.current).toEqual(saved);
    expect(trigger).toHaveBeenCalledOnce();
    hook.rerender({ session: B });
    await act(async () => {});
    expect(trigger).toHaveBeenCalledOnce();

    await visibility("hidden");
    expect(hook.result.current).toBe("checking");
    await act(() => vi.advanceTimersByTimeAsync(AUTO_ANSIBLEX_TRIGGER_MS));
    expect(status).toHaveBeenCalledOnce();
    expect(trigger).toHaveBeenCalledOnce();
    await visibility("visible");
    expect(trigger).toHaveBeenCalledTimes(2);

    hook.rerender({ session: null });
    expect(hook.result.current).toBe("checking");
    await act(() => vi.advanceTimersByTimeAsync(AUTO_ANSIBLEX_TRIGGER_MS));
    expect(trigger).toHaveBeenCalledTimes(2);
  });

  it("does not re-expose prior proof after logging out until the browser is reverified", async () => {
    const { hook, status, trigger } = setup();
    await act(async () => {});
    expect(hook.result.current).toEqual(saved);
    expect(trigger).toHaveBeenCalledOnce();
    hook.rerender({ session: null });
    status.mockImplementation(() => new Promise(() => {}));
    hook.rerender({ session: A });
    await act(async () => {});
    expect(hook.result.current).toBe("checking");
    expect(trigger).toHaveBeenCalledOnce();
  });

  it("never schedules when disabled and conceals a new session's data after a cookie replacement", async () => {
    const { hook, me, status, trigger } = setup(null);
    await act(async () => {});
    expect(status).not.toHaveBeenCalled();
    me.mockResolvedValue({
      kind: "ok",
      value: {
        loginAvailable: true,
        autoAnsiblexAvailable: true,
        session: { ...B, expiresAt: "2027-01-20T00:00:00.000Z" },
      },
    });
    hook.rerender({ session: A });
    await act(async () => {});
    expect(status).toHaveBeenCalledOnce();
    expect(trigger).not.toHaveBeenCalled();
    expect(hook.result.current).toBe("unavailable");
  });

  it("fails closed on a refused status and does not kick during the next cadence", async () => {
    const { hook, status, trigger } = setup();
    await act(async () => {});
    expect(trigger).toHaveBeenCalledOnce();
    status.mockResolvedValue({ kind: "error", code: "unauthorized" });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(hook.result.current).toBe("unavailable");
    await act(() => vi.advanceTimersByTimeAsync(AUTO_ANSIBLEX_TRIGGER_MS));
    expect(status).toHaveBeenCalledTimes(2);
    expect(trigger).toHaveBeenCalledOnce();
  });
});
