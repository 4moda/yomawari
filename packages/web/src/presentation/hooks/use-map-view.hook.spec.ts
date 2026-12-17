import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMapView } from "./use-map-view.hook";

describe("useMapView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const left = () => renderHook(() => useMapView()).result.current[0];

  it("remembers where the map was left, for the next mount", () => {
    const first = renderHook(() => useMapView());
    expect(first.result.current[0]).toBeNull();

    first.result.current[1]({ k: 16, x: -1100, y: -2700 });
    first.rerender();

    expect(first.result.current[0]).toBeNull(); // as it was at this mount
    expect(left()).toEqual({ k: 16, x: -1100, y: -2700 });
  });

  it.each(["not JSON", "null", '{"k":0,"x":0,"y":0}', '{"k":99,"x":0,"y":0}', '{"k":2,"x":"1"}'])(
    "ignores %s",
    (stored) => {
      localStorage.setItem("yomawari.map-view", stored);

      expect(left()).toBeNull();
    },
  );

  it("does without localStorage when the browser refuses it", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useMapView());

    expect(result.current[0]).toBeNull();
    expect(() => {
      result.current[1]({ k: 1, x: 0, y: 0 });
    }).not.toThrow();
  });
});
