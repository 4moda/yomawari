import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useLocationHash } from "./use-location-hash.hook";

/** Sets the hash as a link would (jsdom fires hashchange on its own, but later). */
function goTo(hash: string) {
  act(() => {
    window.history.pushState(null, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

describe("useLocationHash", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("is empty without a hash", () => {
    const { result } = renderHook(() => useLocationHash());

    expect(result.current).toBe("");
  });

  it("follows the hash as it changes", () => {
    const { result } = renderHook(() => useLocationHash());

    goTo("#/about");
    expect(result.current).toBe("#/about");
    goTo("#/settings");
    expect(result.current).toBe("#/settings");
    goTo("#/local");
    expect(result.current).toBe("#/local");
    goTo("#/");
    expect(result.current).toBe("#/");
  });
});
