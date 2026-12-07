import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import { AuthApiProvider, useAuthApi } from "./auth-api.provider";

const loggedOut = { character: null, loginAvailable: true };
const api: AuthApi = {
  me: () => Promise.resolve({ kind: "ok", value: loggedOut }),
  logout: () => Promise.resolve({ kind: "ok", value: loggedOut }),
};

describe("AuthApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useAuthApi(), {
      wrapper: ({ children }) => <AuthApiProvider api={api}>{children}</AuthApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useAuthApi())).toThrow(/AuthApiProvider/);
    vi.restoreAllMocks();
  });
});
