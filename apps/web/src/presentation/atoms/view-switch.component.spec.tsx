import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { ViewSwitch } from "./view-switch.component";

describe("ViewSwitch", () => {
  it("is a labelled group with the shown screen's button pressed", () => {
    render(<ViewSwitch value="universe" onChange={vi.fn()} />, { wrapper: I18nProvider });

    const group = screen.getByRole("group", { name: "Screen" });
    expect(
      [...group.querySelectorAll("button")].map((b) => [
        b.textContent,
        b.getAttribute("aria-pressed"),
      ]),
    ).toEqual([
      ["Neighbourhood", "false"],
      ["Universe", "true"],
    ]);
  });

  it("reports the chosen screen", () => {
    const onChange = vi.fn();
    render(<ViewSwitch value="neighborhood" onChange={onChange} />, { wrapper: I18nProvider });

    fireEvent.click(screen.getByRole("button", { name: "Universe" }));

    expect(onChange).toHaveBeenCalledWith("universe");
  });
});
