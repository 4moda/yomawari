import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { FollowToggle } from "./follow-toggle.component";

describe("FollowToggle", () => {
  it.each([true, false])("is a named toggle button, pressed: %s", (following) => {
    const onChange = vi.fn();
    render(<FollowToggle following={following} onChange={onChange} />, { wrapper: I18nProvider });

    const button = screen.getByRole("button", { name: "Follow my location" });
    expect(button.getAttribute("aria-pressed")).toBe(String(following));
    expect(button.getAttribute("title")).toBe("Follow my location");
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledWith(!following);
  });
});
