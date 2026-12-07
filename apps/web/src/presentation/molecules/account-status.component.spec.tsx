import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AuthState } from "../hooks/use-auth.hook";
import { I18nProvider } from "../providers/i18n.provider";
import { AccountStatus } from "./account-status.component";

function show(state: AuthState, onLogOut = vi.fn()) {
  const { container } = render(<AccountStatus state={state} onLogOut={onLogOut} />, {
    wrapper: I18nProvider,
  });
  return container.firstElementChild;
}

describe("AccountStatus", () => {
  it("links to the login when logged out", () => {
    show({ status: "ok", value: { character: null, loginAvailable: true } });

    const link = screen.getByRole("link", { name: "Log in with EVE Online" });
    expect(link.getAttribute("href")).toBe("/api/auth/login");
  });

  it("shows the portrait, the name and a log out button when logged in", () => {
    const onLogOut = vi.fn();
    const box = show(
      {
        status: "ok",
        value: { character: { id: 91000001, name: "Some Pilot" }, loginAvailable: true },
      },
      onLogOut,
    );

    const portrait = box?.querySelector("img");
    expect(portrait?.getAttribute("src")).toBe(
      "https://images.evetech.net/characters/91000001/portrait?size=32",
    );
    expect(portrait?.getAttribute("alt")).toBe("");
    expect(screen.getByText("Some Pilot")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogOut).toHaveBeenCalledTimes(1);
  });

  it.each<[string, AuthState]>([
    ["while loading", { status: "loading" }],
    ["after a failure", { status: "error" }],
    [
      "when the server has no login",
      { status: "ok", value: { character: null, loginAvailable: false } },
    ],
  ])("is an empty box %s", (_name, state) => {
    const box = show(state);

    expect(box?.childElementCount).toBe(0);
  });
});
