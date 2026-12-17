import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GameClientApi } from "../../application/game-client-api.port";
import { GameClientApiProvider, useGameClientApi } from "./game-client-api.provider";

const api: GameClientApi = {
  online: () => Promise.resolve({ kind: "ok", value: { online: true } }),
  setWaypoint: () => Promise.resolve({ kind: "ok", value: { status: "sent" } }),
  showInformation: () => Promise.resolve({ kind: "ok", value: { status: "sent" } }),
};

describe("GameClientApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useGameClientApi(), {
      wrapper: ({ children }) => (
        <GameClientApiProvider api={api}>{children}</GameClientApiProvider>
      ),
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useGameClientApi())).toThrow(/GameClientApiProvider/);
    vi.restoreAllMocks();
  });
});
