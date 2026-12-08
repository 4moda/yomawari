import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { SettingsApi } from "../../application/settings-api.port";
import { SettingsApiProvider, useSettingsApi } from "./settings-api.provider";

const defaults: SettingsDto = { intelChannels: [], watchRange: 2, locale: "en" };
const api: SettingsApi = {
  get: () => Promise.resolve({ kind: "ok", value: defaults }),
  update: () => Promise.resolve({ kind: "ok", value: defaults }),
};

describe("SettingsApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useSettingsApi(), {
      wrapper: ({ children }) => <SettingsApiProvider api={api}>{children}</SettingsApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useSettingsApi())).toThrow(/SettingsApiProvider/);
    vi.restoreAllMocks();
  });
});
