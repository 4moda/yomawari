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

describe("useAuth", () => {
  it("is loading, then gives who is logged in", async () => {
    const api: AuthApi = {
      me: () => Promise.resolve({ kind: "ok", value: pilot }),
      logout: () => Promise.reject(new Error("not used")),
    };
    const { result } = render(api);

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

  it("logs out, then asks again who is logged in", async () => {
    const me = vi
      .fn<AuthApi["me"]>()
      .mockResolvedValueOnce({ kind: "ok", value: pilot })
      .mockResolvedValue({ kind: "ok", value: loggedOut });
    const logout = vi.fn<AuthApi["logout"]>(() =>
      Promise.resolve({ kind: "ok", value: loggedOut }),
    );
    const { result } = render({ me, logout });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: pilot });
    });

    await act(() => result.current.logOut());

    expect(logout).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: loggedOut });
    });
    expect(me).toHaveBeenCalledTimes(2);
  });

  it("asks again even when the log out fails", async () => {
    const me = vi.fn<AuthApi["me"]>(() => Promise.resolve({ kind: "ok", value: pilot }));
    const { result } = render({ me, logout: () => Promise.reject(new Error("offline")) });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: pilot });
    });

    await act(() => result.current.logOut());

    await waitFor(() => {
      expect(me).toHaveBeenCalledTimes(2);
    });
    expect(result.current.state).toEqual({ status: "ok", value: pilot });
  });
});
