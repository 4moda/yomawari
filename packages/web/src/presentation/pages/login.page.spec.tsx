import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import type { AuthState } from "../hooks/use-auth.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { LoginPage } from "./login.page";

const loggedOut: AuthState = { status: "ok", value: { loginAvailable: true, session: null } };

function show(state: AuthState, over: { loginFailed?: boolean; dataDeleted?: boolean } = {}) {
  render(
    <LoginPage
      state={state}
      loginFailed={false}
      dataDeleted={false}
      loginLink={createRef()}
      {...over}
    />,
    { wrapper: I18nProvider },
  );
}

const login = () => screen.queryByRole("link", { name: "Log in with EVE Online" });

describe("LoginPage", () => {
  it("offers the login with CCP's own button, and says what comes next", () => {
    show(loggedOut);

    expect(login()?.getAttribute("href")).toBe("/api/auth/login");
    expect(login()?.querySelector("img")?.getAttribute("src")).toContain("eve-sso-login");
    expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "1Choose a character and allow access",
      "2Accept the terms of use",
      "3Set up intel reports",
      "Your location: alerts about enemies nearby",
      "Your contacts: telling friends from enemies",
      "Your game client: setting destinations and showing info windows",
      "Structures: showing Ansiblex jump bridges",
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells of a failed login and of deleted data", () => {
    show(loggedOut, { loginFailed: true, dataDeleted: true });

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Your saved data was deleted.");
  });

  it.each<[AuthState, string]>([
    [{ status: "loading" }, "Checking your session…"],
    [
      { status: "ok", value: { loginAvailable: false, session: null } },
      "EVE SSO is not configured.",
    ],
  ])("offers no login when there is none to offer (%#)", (state, text) => {
    show(state);

    expect(screen.getByText(text)).toBeTruthy();
    expect(login()).toBeNull();
    expect(screen.getByRole("link", { name: "About and licences" })).toBeTruthy();
  });
});
