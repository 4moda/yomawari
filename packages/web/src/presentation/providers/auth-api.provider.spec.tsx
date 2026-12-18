import { act, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import { AuthApiProvider, useAuth } from "./auth-api.provider";

const pilot = {
  loginAvailable: true,
  session: {
    characterId: 91000001,
    characterName: "Some Pilot",
    scopes: [],
    createdAt: "2026-12-08T12:00:00.000Z",
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  },
};

describe("AuthApiProvider", () => {
  it("checks once and shares logout between the page and a detached portal", async () => {
    const me = vi.fn<AuthApi["me"]>().mockResolvedValue({ kind: "ok", value: pilot });
    const logout = vi.fn<AuthApi["logout"]>().mockResolvedValue({ kind: "ok", value: undefined });
    const detached = document.implementation.createHTMLDocument();

    function Account() {
      const auth = useAuth();
      const session = auth.state.status === "ok" ? auth.state.value.session : null;
      return (
        <button onClick={() => void auth.logOut()}>{session?.characterName ?? "Signed out"}</button>
      );
    }

    render(
      <AuthApiProvider api={{ me, logout }}>
        <Account />
        {createPortal(<Account />, detached.body)}
      </AuthApiProvider>,
    );
    await screen.findByText("Some Pilot");
    expect(detached.body.textContent).toBe("Some Pilot");
    expect(me).toHaveBeenCalledTimes(1);

    const button = detached.body.querySelector("button");
    if (button === null) throw new Error("Expected portal account button");
    await act(async () => {
      button.click();
      await Promise.resolve();
    });
    expect(await screen.findByText("Signed out")).toBeTruthy();
    expect(detached.body.textContent).toBe("Signed out");
    expect(logout).toHaveBeenCalledTimes(1);
    expect(me).toHaveBeenCalledTimes(1);
  });
});
