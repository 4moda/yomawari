import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AuthState } from "../hooks/use-auth.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { AccountStatus } from "./account-status.component";

const pilot = {
  loginAvailable: true,
  session: {
    characterId: 91000001,
    characterName: "Some Pilot",
    scopes: [],
    createdAt: "2026-12-08T12:00:00.000Z",
    expiresAt: "2027-01-07T12:00:00.000Z",
  },
};
const loggedOut = { loginAvailable: true, session: null };

function show(state: AuthState, loggingOut = false, onLogOut = vi.fn(() => Promise.resolve(true))) {
  const { container } = render(
    <AccountStatus state={state} loggingOut={loggingOut} onLogOut={onLogOut} />,
    { wrapper: I18nProvider },
  );
  return container.firstElementChild;
}

/** Logged in; the log out answers `ok` and, when it is true, shows the login link. */
function Harness({ ok }: { ok: boolean }) {
  const [state, setState] = useState<AuthState>({ status: "ok", value: pilot });
  return (
    <AccountStatus
      state={state}
      loggingOut={false}
      onLogOut={() => {
        if (ok) setState({ status: "ok", value: loggedOut });
        return Promise.resolve(ok);
      }}
    />
  );
}

describe("AccountStatus", () => {
  it("links to the login when logged out and hides settings", () => {
    show({ status: "ok", value: loggedOut });

    const link = screen.getByRole("link", { name: "Log in with EVE Online" });
    expect(link.getAttribute("href")).toBe("/api/auth/login");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });

  it("shows the portrait, the name, a settings link and a log out button when logged in", () => {
    const onLogOut = vi.fn(() => Promise.resolve(true));
    const box = show({ status: "ok", value: pilot }, false, onLogOut);

    const portrait = box?.querySelector("img");
    expect(portrait?.getAttribute("src")).toBe(
      "https://images.evetech.net/characters/91000001/portrait?size=32",
    );
    expect(portrait?.getAttribute("alt")).toBe("");
    expect(screen.getByText("Some Pilot")).toBeTruthy();
    const settingsLink = screen.getByRole("link", { name: "Settings" });
    expect(settingsLink.getAttribute("href")).toBe("#/settings");

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogOut).toHaveBeenCalledTimes(1);
  });

  it("disables the log out button while logging out", () => {
    show({ status: "ok", value: pilot }, true);

    expect(screen.getByRole("button", { name: "Log out" }).hasAttribute("disabled")).toBe(true);
  });

  it("moves the focus to the login link after a log out", async () => {
    render(<Harness ok />, { wrapper: I18nProvider });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Log out" }));
      await Promise.resolve();
    });

    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: "Log in with EVE Online" }),
    );
  });

  it("gives the focus back to the button when the log out fails", async () => {
    render(<Harness ok={false} />, { wrapper: I18nProvider });
    const button = screen.getByRole("button", { name: "Log out" });

    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    expect(document.activeElement).toBe(button);
  });

  it.each<[string, AuthState]>([
    ["while loading", { status: "loading" }],
    ["after a failure", { status: "error" }],
    [
      "when the server has no login",
      { status: "ok", value: { loginAvailable: false, session: null } },
    ],
  ])("is an empty box %s", (_name, state) => {
    const box = show(state);

    expect(box?.childElementCount).toBe(0);
  });
});
