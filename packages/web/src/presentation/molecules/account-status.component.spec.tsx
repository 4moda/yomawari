import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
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
const rosterPilot = { ...pilot, rosterAvailable: true as const };

function rosterApi() {
  return {
    me: vi.fn(() => Promise.resolve({ kind: "ok" as const, value: rosterPilot })),
    logout: vi.fn(() => Promise.resolve({ kind: "ok" as const, value: undefined })),
    roster: vi.fn(() =>
      Promise.resolve({
        kind: "ok" as const,
        value: {
          activeCharacterId: pilot.session.characterId,
          characters: [
            { characterId: 91000002, characterName: "Second Pilot" },
            { characterId: pilot.session.characterId, characterName: pilot.session.characterName },
          ],
        },
      }),
    ),
    startAddCharacter: vi.fn(() =>
      Promise.resolve({ kind: "error" as const, code: "internal" as const }),
    ),
  } satisfies AuthApi;
}

function show(state: AuthState, loggingOut = false, onLogOut = vi.fn(() => Promise.resolve(true))) {
  const { container } = render(
    <AccountStatus state={state} loggingOut={loggingOut} onLogOut={onLogOut} />,
    { wrapper: I18nProvider },
  );
  return container.firstElementChild;
}

/** Logged in; the log out answers `ok` and, when it is true, shows the login link. */
function Harness({ ok, withRoster = false }: { ok: boolean; withRoster?: boolean }) {
  const [state, setState] = useState<AuthState>({
    status: "ok",
    value: withRoster ? rosterPilot : pilot,
  });
  const [api] = useState(rosterApi);
  return (
    <AccountStatus
      state={state}
      {...(withRoster ? { rosterApi: api } : {})}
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
    expect(screen.queryByRole("button", { name: "Add character" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogOut).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "marks where something can be put right, and says what (roster: %s)",
    async (withRoster) => {
      render(
        <AccountStatus
          state={{ status: "ok", value: withRoster ? rosterPilot : pilot }}
          {...(withRoster ? { rosterApi: rosterApi() } : {})}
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
    },
  );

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

  it("keeps the current portrait and actions in one disclosure without switching accounts", async () => {
    const api = rosterApi();
    render(
      <AccountStatus
        state={{ status: "ok", value: rosterPilot }}
        rosterApi={api}
        loggingOut={false}
        onLogOut={vi.fn(() => Promise.resolve(true))}
      />,
      { wrapper: I18nProvider },
    );
    const trigger = screen.getByLabelText("Characters: Some Pilot");
    expect(trigger.textContent).toBe("");
    expect(trigger.querySelector("img")?.getAttribute("width")).toBe("28");
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("#/settings");
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull();
    expect(api.roster).not.toHaveBeenCalled();

    fireEvent.click(trigger);
    const list = await screen.findByRole("list", { name: "Characters" });
    await waitFor(() => {
      expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    });
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toBe("Some PilotCurrent");
    expect(list.querySelectorAll("img")).toHaveLength(2);
    expect(within(list).queryByRole("button", { name: /switch/i })).toBeNull();

    const add = screen.getByRole("button", { name: "Add character" });
    fireEvent.click(add);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not add the character");
    expect(add.hasAttribute("disabled")).toBe(false);
    fireEvent.click(add);
    await waitFor(() => {
      expect(add.hasAttribute("disabled")).toBe(false);
    });
    expect(api.startAddCharacter).toHaveBeenCalledTimes(2);
  });

  it("offers log out but no Settings route in the local switch preview", async () => {
    render(
      <AccountStatus
        state={{ status: "ok", value: rosterPilot }}
        rosterApi={rosterApi()}
        switchPilot={{ generation: 0, onStarting: vi.fn() }}
        loggingOut={false}
        onLogOut={vi.fn(() => Promise.resolve(true))}
      />,
      { wrapper: I18nProvider },
    );
    fireEvent.click(screen.getByLabelText("Characters: Some Pilot"));
    expect(await screen.findByRole("button", { name: "Log out" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });

  it.each([true, false])(
    "keeps focus on the expected control after roster logout returns %s",
    async (ok) => {
      render(<Harness ok={ok} withRoster />, { wrapper: I18nProvider });
      fireEvent.click(screen.getByLabelText("Characters: Some Pilot"));
      const logout = await screen.findByRole("button", { name: "Log out" });
      await act(async () => {
        fireEvent.click(logout);
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(
        ok ? screen.getByRole("link", { name: "Log in with EVE Online" }) : logout,
      );
    },
  );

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
