import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { DismissibleNotice } from "./dismissible-notice.component";

describe("DismissibleNotice", () => {
  it("shows the message as an alert and reports the close button", () => {
    const onDismiss = vi.fn();
    render(<DismissibleNotice message="Something failed." onDismiss={onDismiss} />, {
      wrapper: I18nProvider,
    });

    expect(screen.getByRole("alert").textContent).toContain("Something failed.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
