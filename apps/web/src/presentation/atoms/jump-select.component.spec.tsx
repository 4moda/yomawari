import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { JumpSelect } from "./jump-select.component";

describe("JumpSelect", () => {
  it("offers 1 to 10 jumps and shows the current value", () => {
    render(<JumpSelect value={3} onChange={vi.fn()} />, { wrapper: I18nProvider });

    const select = screen.getByLabelText<HTMLSelectElement>("Jumps");
    expect([...select.options].map((o) => o.value)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
    ]);
    expect(select.value).toBe("3");
  });

  it("reports the chosen number", () => {
    const onChange = vi.fn();
    render(<JumpSelect value={3} onChange={onChange} />, { wrapper: I18nProvider });

    fireEvent.change(screen.getByLabelText("Jumps"), { target: { value: "7" } });

    expect(onChange).toHaveBeenCalledWith(7);
  });
});
