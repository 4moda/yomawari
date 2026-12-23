import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { AlertsOffNote } from "./alerts-off-note.component";

const logs = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock("../providers/intel-logs.provider", () => ({ useIntelLogs: () => logs.value }));

function show(over: object, permissionDenied = false, withAction = true) {
  logs.value = { supported: true, folder: {}, needsPermission: false, ...over };
  render(<AlertsOffNote permissionDenied={permissionDenied} withAction={withAction} />, {
    wrapper: I18nProvider,
  });
  return screen.getByRole("status").textContent;
}

describe("AlertsOffNote", () => {
  it("leads to the settings without a folder", () => {
    expect(show({ folder: null })).toContain("no chat log folder is chosen");
    expect(screen.getByRole("link", { name: "Set it up" }).getAttribute("href")).toBe("#/settings");
  });

  it("asks to read again when the browser needs it, or refused", () => {
    const allowReading = vi.fn(() => Promise.resolve());
    expect(show({ allowReading }, true)).toContain("your chat logs cannot be read");
    fireEvent.click(screen.getByRole("button", { name: "Allow reading" }));
    expect(allowReading).toHaveBeenCalledOnce();
  });

  it("has nothing to press in the feed's own window", () => {
    expect(show({ needsPermission: true }, false, false)).toContain("cannot be read");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says what to do when the log has no system, or the browser cannot read logs", () => {
    expect(show({})).toContain("Turn on chat logging in EVE");
    document.body.innerHTML = "";
    expect(show({ supported: false, folder: null })).toContain("Chrome or Edge");
  });
});
