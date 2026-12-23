import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActivityApi } from "../../application/activity-api.port";
import { ActivityApiProvider, useActivityApi } from "./activity-api.provider";

const api: ActivityApi = {
  systems: () => Promise.resolve({ kind: "ok", value: { formatVersion: 1, systemActivities: [] } }),
  subscribeKillReports: () => () => undefined,
  recentKills: () => Promise.resolve({ kind: "error", code: "unavailable" }),
  systemKills: () => Promise.resolve({ kind: "error", code: "unavailable" }),
};

describe("ActivityApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useActivityApi(), {
      wrapper: ({ children }) => <ActivityApiProvider api={api}>{children}</ActivityApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useActivityApi())).toThrow(/ActivityApiProvider/);
    vi.restoreAllMocks();
  });
});
