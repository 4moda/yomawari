import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { ZoomControls } from "./zoom-controls.component";

describe("ZoomControls", () => {
  it("is a labelled group of three buttons", () => {
    render(<ZoomControls onZoomIn={vi.fn()} onZoomOut={vi.fn()} onReset={vi.fn()} />, {
      wrapper: I18nProvider,
    });

    const group = screen.getByRole("group", { name: "Zoom" });
    expect([...group.querySelectorAll("button")].map((b) => b.getAttribute("type"))).toEqual([
      "button",
      "button",
      "button",
    ]);
  });

  it("names each icon button, with the name as its tooltip", () => {
    render(<ZoomControls onZoomIn={vi.fn()} onZoomOut={vi.fn()} onReset={vi.fn()} />, {
      wrapper: I18nProvider,
    });

    for (const name of ["Zoom in", "Zoom out", "Reset zoom"]) {
      const button = screen.getByRole("button", { name });
      expect(button.getAttribute("title")).toBe(name);
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("reports each button", () => {
    const onZoomIn = vi.fn();
    const onZoomOut = vi.fn();
    const onReset = vi.fn();
    render(<ZoomControls onZoomIn={onZoomIn} onZoomOut={onZoomOut} onReset={onReset} />, {
      wrapper: I18nProvider,
    });

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));

    expect([onZoomIn, onZoomOut, onReset].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });
});
