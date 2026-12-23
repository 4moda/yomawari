import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useGuideClosed } from "./use-guide-closed.hook";

describe("useGuideClosed", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("is open until closed, and remembers it", () => {
    const { result } = renderHook(() => useGuideClosed());
    expect(result.current[0]).toBe(false);

    act(() => {
      result.current[1]();
    });

    expect(result.current[0]).toBe(true);
    expect(renderHook(() => useGuideClosed()).result.current[0]).toBe(true);
  });

  it("still closes when the browser refuses localStorage", () => {
    const refuse = () => {
      throw new Error("blocked");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    const { result } = renderHook(() => useGuideClosed());

    act(() => {
      result.current[1]();
    });

    expect(result.current[0]).toBe(true);
  });
});
