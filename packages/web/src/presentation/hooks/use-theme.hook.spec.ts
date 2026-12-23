import type { Theme } from "@yomawari/shared/settings";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { showRememberedTheme, useTheme } from "./use-theme.hook";

const shown = () => document.documentElement.dataset["theme"];

describe("the theme", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    delete document.documentElement.dataset["theme"];
  });

  it("is dark until one was chosen, then starts with the last one", () => {
    showRememberedTheme();
    expect(shown()).toBe("dark");

    const { rerender } = renderHook(
      ({ theme }: { theme: Theme | undefined }) => {
        useTheme(theme);
      },
      { initialProps: { theme: undefined as Theme | undefined } },
    );
    expect(shown()).toBe("dark");

    rerender({ theme: "light" });
    expect(shown()).toBe("light");
    // Logged out: there are no settings, and the page stays as it is.
    rerender({ theme: undefined });
    expect(shown()).toBe("light");

    delete document.documentElement.dataset["theme"];
    showRememberedTheme();
    expect(shown()).toBe("light");
  });

  it("is still shown when the browser refuses localStorage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    showRememberedTheme();
    expect(shown()).toBe("dark");

    renderHook(() => {
      useTheme("light");
    });
    expect(shown()).toBe("light");
  });
});
