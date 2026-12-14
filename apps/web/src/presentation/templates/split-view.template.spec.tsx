import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SplitViewTemplate } from "./split-view.template";

function view(dock?: string) {
  return (
    <SplitViewTemplate
      main={<span>map</span>}
      {...(dock !== undefined && { dock: <span>{dock}</span> })}
      dockSeparatorLabel="Resize dock"
      panelTop={<span>top</span>}
      panelBottom={<span>bottom</span>}
      panelLabel="Information"
      separatorLabel="Resize"
      panelSeparatorLabel="Resize parts"
    />
  );
}

function show(dock?: string) {
  return render(view(dock));
}

// Dragging and the keys need a laid-out page: the E2E test covers them.
describe("SplitViewTemplate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("puts the main area, a focusable vertical separator and the panel side by side", () => {
    show();

    const separator = screen.getByRole("separator", { name: "Resize" });
    expect(separator.getAttribute("aria-orientation")).toBe("vertical");
    expect(separator.tabIndex).toBe(0);
    expect(screen.getByText("map")).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Information" }).textContent).toBe(
      "topbottom",
    );
  });

  it("divides the panel with a focusable horizontal separator", () => {
    show();

    const separator = screen.getByRole("separator", { name: "Resize parts" });
    expect(separator.getAttribute("aria-orientation")).toBe("horizontal");
    expect(separator.tabIndex).toBe(0);
    expect(screen.getByRole("complementary", { name: "Information" }).contains(separator)).toBe(
      true,
    );
  });

  it("adds and removes the dock below the main area, which stays as it is", () => {
    const { rerender } = show();
    const map = screen.getByText("map");
    expect(screen.queryByRole("separator", { name: "Resize dock" })).toBeNull();

    rerender(view("dock"));
    expect(
      screen.getByRole("separator", { name: "Resize dock" }).getAttribute("aria-orientation"),
    ).toBe("horizontal");
    expect(screen.getByText("dock")).toBeTruthy();

    rerender(view());
    expect(screen.queryByText("dock")).toBeNull();
    // The same element: the main area was not mounted again.
    expect(screen.getByText("map")).toBe(map);
  });

  it("stacks the panes in a narrow window", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    show();

    expect(screen.getByRole("separator", { name: "Resize" }).getAttribute("aria-orientation")).toBe(
      "horizontal",
    );
  });

  it("still shows both sides when the browser refuses localStorage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    show();

    expect(screen.getByRole("separator", { name: "Resize" })).toBeTruthy();
    expect(screen.getByText("map")).toBeTruthy();
  });
});
