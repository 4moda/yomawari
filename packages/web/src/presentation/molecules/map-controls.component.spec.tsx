import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { MapControls } from "./map-controls.component";

function show(props: Partial<ComponentProps<typeof MapControls>> = {}) {
  render(
    <MapControls
      onZoomIn={vi.fn()}
      onZoomOut={vi.fn()}
      onReset={vi.fn()}
      onShowAll={vi.fn()}
      {...props}
    />,
    {
      wrapper: I18nProvider,
    },
  );
}

describe("MapControls", () => {
  it("names each icon button, with the name as its tooltip, in two groups", () => {
    show({ onFollowingChange: vi.fn(), onRefreshLocation: vi.fn() });

    const names = (group: string) =>
      [...screen.getByRole("group", { name: group }).querySelectorAll("button")].map((button) => {
        expect(button.title).toBe(button.getAttribute("aria-label"));
        expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
        return button.title;
      });
    expect(names("Zoom")).toEqual(["Zoom in", "Zoom out", "Reset zoom", "Show the whole map"]);
    expect(names("My location")).toEqual(["Follow my location", "Refresh location"]);
  });

  it("reports each button", () => {
    const actions = {
      onZoomIn: vi.fn(),
      onZoomOut: vi.fn(),
      onReset: vi.fn(),
      onShowAll: vi.fn(),
      onRefreshLocation: vi.fn(),
    };
    show(actions);

    for (const name of [
      "Zoom in",
      "Zoom out",
      "Reset zoom",
      "Show the whole map",
      "Refresh location",
    ]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }

    for (const action of Object.values(actions)) expect(action).toHaveBeenCalledOnce();
  });

  it.each([true, false])("says whether it follows, and switches it: %s", (following) => {
    const onFollowingChange = vi.fn();
    show({ following, onFollowingChange });

    const button = screen.getByRole("button", { name: "Follow my location" });
    expect(button.getAttribute("aria-pressed")).toBe(String(following));
    fireEvent.click(button);
    expect(onFollowingChange).toHaveBeenCalledWith(!following);
  });

  it("has the picker in place of the toggle", () => {
    show({ onFollowingChange: vi.fn(), followPicker: <button type="button">Picker</button> });

    expect(screen.getByRole("button", { name: "Picker" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Follow my location" })).toBeNull();
  });

  it("has only the zoom while there is no location", () => {
    show();

    expect(screen.getAllByRole("group")).toHaveLength(1);
  });
});
