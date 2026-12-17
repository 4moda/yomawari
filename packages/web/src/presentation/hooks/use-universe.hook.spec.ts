import { createElement, type ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import type { UniverseFile } from "@yomawari/shared/universe";
import { describe, expect, it, vi } from "vitest";
import type { UniverseSource } from "../../application/universe-source.port";
import { UniverseSourceProvider } from "../providers/universe-source.provider";
import { useUniverse } from "./use-universe.hook";

const file = { sde: { buildNumber: 3772124 } } as UniverseFile;

function wrapperFor(source: UniverseSource) {
  return ({ children }: { children: ReactNode }) =>
    createElement(UniverseSourceProvider, { source, children });
}

describe("useUniverse", () => {
  it("is loading until the file comes, then gives it", async () => {
    const source = { load: () => Promise.resolve(file) };

    const { result } = renderHook(() => useUniverse(), { wrapper: wrapperFor(source) });

    expect(result.current).toEqual({ status: "loading" });
    await waitFor(() => {
      expect(result.current).toEqual({ status: "ok", value: file });
    });
  });

  it("gives an error when the load fails", async () => {
    const source = { load: () => Promise.reject(new Error("offline")) };

    const { result } = renderHook(() => useUniverse(), { wrapper: wrapperFor(source) });

    await waitFor(() => {
      expect(result.current).toEqual({ status: "error" });
    });
  });

  it("loads the file once for the session", async () => {
    const source = { load: vi.fn(() => Promise.resolve(file)) };
    const wrapper = wrapperFor(source);

    const first = renderHook(() => useUniverse(), { wrapper });
    await waitFor(() => {
      expect(first.result.current.status).toBe("ok");
    });
    first.unmount();
    const second = renderHook(() => useUniverse(), { wrapper });

    await waitFor(() => {
      expect(second.result.current).toEqual({ status: "ok", value: file });
    });
    expect(source.load).toHaveBeenCalledTimes(1);
  });
});
