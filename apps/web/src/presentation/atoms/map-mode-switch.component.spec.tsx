import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { MapModeSwitch } from "./map-mode-switch.component";

describe("MapModeSwitch", () => {
  it("is a labelled group of four toggle buttons with aria-pressed", () => {
    render(<MapModeSwitch mode="security" onChange={vi.fn()} />, { wrapper: I18nProvider });

    const group = screen.getByRole("group", { name: "Map colour mode" });
    const buttons = [...group.querySelectorAll("button")];
    expect(buttons.map((b) => [b.getAttribute("type"), b.textContent])).toEqual([
      ["button", "Security"],
      ["button", "Sovereignty"],
      ["button", "Activity"],
      ["button", "Threats"],
    ]);
    expect(screen.getByRole("button", { name: "Security" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Threats" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("calls onChange when switching to an inactive mode, and ignores clicking the active mode", () => {
    const onChange = vi.fn();
    const { rerender } = render(<MapModeSwitch mode="security" onChange={onChange} />, {
      wrapper: I18nProvider,
    });

    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sovereignty" }));
    expect(onChange).toHaveBeenLastCalledWith("sovereignty");

    fireEvent.click(screen.getByRole("button", { name: "Activity" }));
    expect(onChange).toHaveBeenLastCalledWith("activity");

    fireEvent.click(screen.getByRole("button", { name: "Threats" }));
    expect(onChange).toHaveBeenLastCalledWith("threats");

    rerender(<MapModeSwitch mode="threats" onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Threats" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(onChange).toHaveBeenLastCalledWith("security");
  });

  it("shows mode-specific loading status or failure alert, and nothing when ok or idle", () => {
    const { rerender } = render(
      <MapModeSwitch mode="sovereignty" onChange={vi.fn()} status="loading" />,
      { wrapper: I18nProvider },
    );
    expect(screen.getByRole("status").textContent).toBe("Loading sovereignty…");

    rerender(<MapModeSwitch mode="activity" onChange={vi.fn()} status="failed" />);
    expect(screen.getByRole("alert").textContent).toBe("Could not load activity.");

    rerender(<MapModeSwitch mode="threats" onChange={vi.fn()} status="loading" />);
    expect(screen.getByRole("status").textContent).toBe("Loading threats…");

    rerender(<MapModeSwitch mode="threats" onChange={vi.fn()} status="failed" />);
    expect(screen.getByRole("alert").textContent).toBe("Could not load threats.");

    rerender(<MapModeSwitch mode="threats" onChange={vi.fn()} status="ok" />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
