import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SegmentedSwitch } from "./segmented-switch.component";

describe("SegmentedSwitch", () => {
  it("presses the chosen button and reports only a change", () => {
    const onChange = vi.fn();
    render(
      <SegmentedSwitch
        label="View"
        options={[
          { value: "a", text: "First" },
          { value: "b", text: "Second" },
        ]}
        value="a"
        onChange={onChange}
      />,
    );

    expect(screen.getByRole("group", { name: "View" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "First" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "First" }));
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Second" }));
    expect(onChange).toHaveBeenCalledWith("b");
  });
});
