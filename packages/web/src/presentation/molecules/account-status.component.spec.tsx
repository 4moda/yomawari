import { act, fireEvent, render, screen, within } from "@testing-library/react";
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

  it("has the settings and the menu with the name and the log out when logged in", async () => {
    const onLogOut = vi.fn(() => Promise.resolve(true));
    show({ status: "ok", value: pilot }, false, onLogOut);

    const settingsLink = screen.getByRole("link", { name: "Settings" });
    expect(settingsLink.getAttribute("href")).toBe("#/settings");
    expect(settingsLink.getAttribute("title")).toBe("Settings");
    expect(settingsLink.textContent).toBe("");
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull();

    fireEvent.click(screen.getByLabelText("Characters: Some Pilot"));
    expect((await screen.findByRole("listitem")).textContent).toBe("Some Pilot");
    // Nothing to choose from with one character, but another can be added.
    expect(screen.queryByRole("button", { name: "All characters" })).toBeNull();
    expect(screen.getByRole("link", { name: "Add character" }).getAttribute("href")).toBe(
      "/api/auth/login?add=1",
    );
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogOut).toHaveBeenCalledTimes(1);
  });

  it("switches between all characters and one, and removes an added one", async () => {
    const onShow = vi.fn();
    const onRemove = vi.fn();
    const linkedCharacters = [
      { characterId: 91000002, characterName: "Hauler", scopes: [], loginRequired: true },
    ];
    const status = (shown: number | null) => (
      <AccountStatus
        state={{ status: "ok", value: { ...pilot, linkedCharacters } }}
        loggingOut={false}
        onLogOut={vi.fn(() => Promise.resolve(true))}
        linkedWarnings={new Map([[91000002, "Log in again."]])}
        shown={shown}
        onShow={onShow}
        onRemove={onRemove}
      />
    );
    const { rerender } = render(status(null), { wrapper: I18nProvider });
    const trigger = screen.getByLabelText("Characters: All characters. Log in again.");
    fireEvent.click(trigger);
    const all = await screen.findByRole("button", { name: "All characters" });
    expect(all.getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: "Log in again." }).getAttribute("href")).toBe(
      "/api/auth/login?add=1",
    );
    // Only an added one can be removed: the first one logs out.
    expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove Hauler from this browser" }));
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(91000002);

    fireEvent.click(screen.getByRole("button", { name: "Hauler" }));
    expect(onShow).toHaveBeenLastCalledWith(91000002);
    expect(screen.queryByRole("button", { name: "Hauler" })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    rerender(status(91000002));
    fireEvent.click(screen.getByLabelText(/^Characters: Hauler/));
    fireEvent.click(await screen.findByRole("button", { name: "All characters" }));
    expect(onShow).toHaveBeenLastCalledWith(null);
  });

  it("marks where something can be put right, and says what", async () => {
    render(
      <AccountStatus
        state={{ status: "ok", value: pilot }}
        loggingOut={false}
        onLogOut={vi.fn(() => Promise.resolve(true))}
        loginWarning="Log in again to read intel."
        settingsWarning="Check your clock."
        settingsBubble={<p>A bubble</p>}
      />,
      { wrapper: I18nProvider },
    );

    expect(screen.getByRole("link", { name: "Settings: Check your clock." }).title).toBe(
      "Settings: Check your clock.",
    );
    expect(screen.getByText("A bubble")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Characters: Some Pilot. Log in again to read intel."));
    const login = await screen.findByRole("link", { name: "Log in again to read intel." });
    expect(login.getAttribute("href")).toBe("/api/auth/login");
    expect(login.closest("li")?.textContent).toContain("Some Pilot");
    // Nothing is known about the others.
    expect(screen.getAllByRole("link", { name: /log in/i })).toHaveLength(1);
  });

  it("disables the log out button while logging out", async () => {
    show({ status: "ok", value: pilot }, true);
    fireEvent.click(screen.getByLabelText("Characters: Some Pilot"));

    const button = await screen.findByRole("button", { name: "Log out" });
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("moves the focus to the login link after a log out", async () => {
    render(<Harness ok />, { wrapper: I18nProvider });
    fireEvent.click(screen.getByLabelText("Characters: Some Pilot"));
    const button = await screen.findByRole("button", { name: "Log out" });

    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: "Log in with EVE Online" }),
    );
  });

  it("gives the focus back to the button when the log out fails", async () => {
    render(<Harness ok={false} />, { wrapper: I18nProvider });
    fireEvent.click(screen.getByLabelText("Characters: Some Pilot"));
    const button = await screen.findByRole("button", { name: "Log out" });

    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    expect(document.activeElement).toBe(button);
  });

  it("keeps the portrait and actions in one disclosure", async () => {
    show({ status: "ok", value: pilot });
    const trigger = screen.getByLabelText("Characters: Some Pilot");
    expect(trigger.textContent).toBe("");
    expect(trigger.querySelector("img")?.getAttribute("width")).toBe("28");
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("#/settings");
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull();

    fireEvent.click(trigger);
    const list = await screen.findByRole("list", { name: "Characters" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(list.querySelectorAll("img")).toHaveLength(1);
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
