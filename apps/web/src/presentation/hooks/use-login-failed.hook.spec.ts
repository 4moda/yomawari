import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useLoginFailed } from "./use-login-failed.hook";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("useLoginFailed", () => {
  it("is false on a plain address and leaves it alone", () => {
    window.history.replaceState(null, "", "/?view=x#top");

    const { result } = renderHook(() => useLoginFailed());

    expect(result.current.failed).toBe(false);
    expect(window.location.search + window.location.hash).toBe("?view=x#top");
  });

  it("is true after a failed login, takes the parameter out and keeps the rest", () => {
    window.history.replaceState(null, "", "/?login=failed&view=x#top");

    const { result } = renderHook(() => useLoginFailed());

    expect(result.current.failed).toBe(true);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      "/?view=x#top",
    );
  });

  it("takes out another login value without a message", () => {
    window.history.replaceState(null, "", "/?login=other");

    const { result } = renderHook(() => useLoginFailed());

    expect(result.current.failed).toBe(false);
    expect(window.location.search).toBe("");
  });

  it("hides the message when dismissed", () => {
    window.history.replaceState(null, "", "/?login=failed");
    const { result } = renderHook(() => useLoginFailed());

    act(() => {
      result.current.dismiss();
    });

    expect(result.current.failed).toBe(false);
  });
});
