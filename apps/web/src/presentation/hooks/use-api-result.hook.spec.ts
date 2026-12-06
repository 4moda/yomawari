import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ApiResult, MapApi } from "../../application/map-api.port";
import { MapApiProvider } from "../providers/map-api.provider";
import { useApiResult } from "./use-api-result.hook";

/** An API whose search answers only when the test resolves it. */
function deferredApi() {
  const pending = new Map<string, (result: ApiResult<string>) => void>();
  const api: MapApi = {
    searchSystems: () => Promise.reject(new Error("not used")),
    neighborhood: () => Promise.reject(new Error("not used")),
  };
  const load = (key: string) => () =>
    new Promise<ApiResult<string>>((resolve) => pending.set(key, resolve));
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(MapApiProvider, { api, children });
  return { pending, load, wrapper };
}

describe("useApiResult", () => {
  it("is idle without a key", () => {
    const { load, wrapper } = deferredApi();

    const { result } = renderHook(() => useApiResult(null, load("x")), { wrapper });

    expect(result.current).toEqual({ status: "idle" });
  });

  it("is loading until the answer, then gives the value", async () => {
    const { pending, load, wrapper } = deferredApi();
    const { result } = renderHook(() => useApiResult("a", load("a")), { wrapper });

    expect(result.current).toEqual({ status: "loading", last: null });
    act(() => pending.get("a")?.({ kind: "ok", value: "A" }));

    await waitFor(() => {
      expect(result.current).toEqual({ status: "ok", value: "A" });
    });
  });

  it("gives the error code", async () => {
    const { pending, load, wrapper } = deferredApi();
    const { result } = renderHook(() => useApiResult("a", load("a")), { wrapper });

    act(() => pending.get("a")?.({ kind: "error", code: "notFound" }));

    await waitFor(() => {
      expect(result.current).toEqual({ status: "error", code: "notFound" });
    });
  });

  it("treats a rejected load as internal", async () => {
    const { wrapper } = deferredApi();
    const { result } = renderHook(
      () => useApiResult("a", () => Promise.reject(new Error("boom"))),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current).toEqual({ status: "error", code: "internal" });
    });
  });

  it("keeps the last value while the next key loads", async () => {
    const { pending, load, wrapper } = deferredApi();
    const { result, rerender } = renderHook(({ key }) => useApiResult(key, load(key)), {
      wrapper,
      initialProps: { key: "a" },
    });
    act(() => pending.get("a")?.({ kind: "ok", value: "A" }));
    await waitFor(() => {
      expect(result.current).toEqual({ status: "ok", value: "A" });
    });

    rerender({ key: "b" });

    expect(result.current).toEqual({ status: "loading", last: "A" });
  });

  it("drops an answer that arrives after the key changed", async () => {
    const { pending, load, wrapper } = deferredApi();
    const { result, rerender } = renderHook(({ key }) => useApiResult(key, load(key)), {
      wrapper,
      initialProps: { key: "a" },
    });

    rerender({ key: "b" });
    act(() => pending.get("a")?.({ kind: "ok", value: "A" }));
    expect(result.current).toEqual({ status: "loading", last: null });
    act(() => pending.get("b")?.({ kind: "ok", value: "B" }));

    await waitFor(() => {
      expect(result.current).toEqual({ status: "ok", value: "B" });
    });
  });
});
