import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { AlertsStoppedNotice } from "./alerts-stopped-notice.component";

describe("AlertsStoppedNotice", () => {
  it("says why, links to the login and can be closed", () => {
    const onDismiss = vi.fn();
    render(<AlertsStoppedNotice onDismiss={onDismiss} withLogin />, {
      wrapper: I18nProvider,
    });

    expect(screen.getByRole("alert").textContent).toContain(
      "Enemy alerts stopped: your login has ended.",
    );
    expect(screen.getByRole("link", { name: "Log in again" }).getAttribute("href")).toBe(
      "/api/auth/login",
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("has no link where none is asked for", () => {
    render(<AlertsStoppedNotice onDismiss={vi.fn()} />, {
      wrapper: I18nProvider,
    });

    expect(screen.getByRole("alert").textContent).toContain("Enemy alerts stopped");
    expect(screen.queryByRole("link")).toBeNull();
  });
});
