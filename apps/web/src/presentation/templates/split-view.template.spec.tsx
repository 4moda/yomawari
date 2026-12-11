import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SplitViewTemplate } from "./split-view.template";

function show() {
  render(
    <SplitViewTemplate
      main={<span>map</span>}
      panelTop={<span>top</span>}
      panelBottom={<span>bottom</span>}
      panelLabel="Information"
      separatorLabel="Resize"
      panelSeparatorLabel="Resize parts"
    />,
  );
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
