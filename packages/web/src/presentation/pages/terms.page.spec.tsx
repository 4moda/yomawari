import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../providers/i18n.provider";
import { TermsPage } from "./terms.page";

function show(ok: boolean) {
  const onAccept = vi.fn(() => Promise.resolve(ok));
  const onLogOut = vi.fn(() => Promise.resolve(ok));
  render(<TermsPage onAccept={onAccept} onLogOut={onLogOut} />, { wrapper: I18nProvider });
  return { onAccept, onLogOut };
}

/** Presses the button and waits for the answer. */
async function press(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
    await Promise.resolve();
  });
}

describe("TermsPage", () => {
  it("shows the terms and does only what the button says", async () => {
    const { onAccept, onLogOut } = show(true);
    expect(screen.getByRole("heading", { level: 2, name: "Terms of use" })).toBeTruthy();

    await press("I agree");
    expect(onAccept).toHaveBeenCalledOnce();
    expect(onLogOut).not.toHaveBeenCalled();
    await press("Log out");
    expect(onLogOut).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says which of the two failed, and can be pressed again", async () => {
    const { onAccept } = show(false);
    await press("I agree");
    expect(screen.getByRole("alert").textContent).toContain("Could not save your answer");
    await press("I agree");
    expect(onAccept).toHaveBeenCalledTimes(2);
    await press("Log out");
    expect(screen.getByRole("alert").textContent).toContain("Could not log out");
  });
});
