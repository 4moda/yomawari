import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandNotice } from "../hooks/use-game-client.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { CommandNotices, DONE_NOTICE_MS } from "./command-notices.component";

const sent: CommandNotice = {
  key: "90000001",
  serial: 1,
  command: "destination",
  outcome: "done",
  characterName: "Test Pilot",
  systemName: "Jita",
};

function show(notice: CommandNotice) {
  const onDismiss = vi.fn();
  render(<CommandNotices notices={[notice]} onDismiss={onDismiss} />, { wrapper: I18nProvider });
  return onDismiss;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("CommandNotices", () => {
  it("says to check the game when the result is unknown, and stays", () => {
    vi.useFakeTimers();
    const onDismiss = show({ ...sent, outcome: "unknown" });

    act(() => {
      vi.advanceTimersByTime(DONE_NOTICE_MS * 2);
    });

    expect(screen.getByRole("alert").textContent).toContain(
      "Test Pilot: no answer in time, so the result is unknown. Check the game before retrying.",
    );
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("says what was done for whom, and takes the success away after a while", () => {
    vi.useFakeTimers();
    const onDismiss = show(sent);

    expect(screen.getByRole("status").textContent).toContain(
      "Test Pilot: destination set to Jita.",
    );
    act(() => {
      vi.advanceTimersByTime(DONE_NOTICE_MS);
    });
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("keeps a failure until it is closed", () => {
    vi.useFakeTimers();
    const onDismiss = show({ ...sent, command: "waypoint", outcome: "failed" });

    expect(screen.getByRole("alert").textContent).toContain(
      "Test Pilot: could not add a waypoint at Jita.",
    );
    act(() => {
      vi.advanceTimersByTime(DONE_NOTICE_MS * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("keeps the other characters when one of several logs in again", () => {
    render(
      <CommandNotices
        notices={[{ ...sent, outcome: "scopeMissing" }]}
        several
        onDismiss={vi.fn()}
      />,
      { wrapper: I18nProvider },
    );
    expect(screen.getByRole("link", { name: "Log in again" }).getAttribute("href")).toBe(
      "/api/auth/login?add=1",
    );
  });

  it.each(["scopeMissing", "loggedOut"] as const)("offers to log in again: %s", (outcome) => {
    show({ ...sent, outcome });

    expect(screen.getByRole("link", { name: "Log in again" }).getAttribute("href")).toBe(
      "/api/auth/login",
    );
  });

  it("names no character for the clipboard", () => {
    show({ ...sent, command: "copy", characterName: null });

    expect(screen.getByRole("status").textContent).toContain("Copied “Jita”.");
  });
});
