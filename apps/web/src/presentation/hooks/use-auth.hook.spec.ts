import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { useAuth } from "./use-auth.hook";

const pilot = { character: { id: 91000001, name: "Some Pilot" }, loginAvailable: true };
const loggedOut = { character: null, loginAvailable: true };

function render(api: AuthApi) {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(AuthApiProvider, { api, children });
  return renderHook(() => useAuth(), { wrapper });
}

/** `me` answers the pilot once, then fails. */
function meOnce() {
  return vi
    .fn<AuthApi["me"]>()
    .mockResolvedValueOnce({ kind: "ok", value: pilot })
    .mockResolvedValue({ kind: "error", code: "internal" });
}

describe("useAuth", () => {
  it("is loading, then gives who is logged in", async () => {
    const { result } = render({
      me: () => Promise.resolve({ kind: "ok", value: pilot }),
      logout: () => Promise.reject(new Error("not used")),
    });

    expect(result.current.state).toEqual({ status: "loading" });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: pilot });
    });
  });

  it.each([
    ["an error answer", () => Promise.resolve({ kind: "error", code: "internal" } as const)],
    ["a rejection", () => Promise.reject(new Error("boom"))],
  ])("is an error after %s", async (_name, me) => {
    const { result } = render({ me, logout: () => Promise.reject(new Error("not used")) });

    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "error" });
    });
  });

  it("logs out and takes the answer as the new state, without asking again", async () => {
    const me = meOnce();
    let finish: (value: { kind: "ok"; value: typeof loggedOut }) => void = () => undefined;
    const logout = vi.fn<AuthApi["logout"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = render({ me, logout });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: pilot });
    });

    let done: Promise<boolean> = Promise.resolve(false);
    act(() => {
      done = result.current.logOut();
    });
    expect(result.current.loggingOut).toBe(true);
    await act(async () => {
      finish({ kind: "ok", value: loggedOut });
      expect(await done).toBe(true);
    });

    expect(result.current).toMatchObject({
      state: { status: "ok", value: loggedOut },
      loggingOut: false,
    });
    expect(me).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an error answer", () => Promise.resolve({ kind: "error", code: "forbidden" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])(
    "keeps the last state when the log out fails with %s (and me fails too)",
    async (_n, logout) => {
      const { result } = render({ me: meOnce(), logout });
      await waitFor(() => {
        expect(result.current.state).toEqual({ status: "ok", value: pilot });
      });

      let ok = true;
      await act(async () => {
        ok = await result.current.logOut();
      });

      expect(ok).toBe(false);
      expect(result.current).toMatchObject({
        state: { status: "ok", value: pilot },
        loggingOut: false,
      });
    },
  );
});
