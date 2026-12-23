import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import copy from "../../locales/en/terms.json";
import { TermsDialog } from "./terms-dialog.component";

function clickBeside(dialog: HTMLElement) {
  fireEvent.pointerDown(dialog);
  fireEvent.pointerUp(dialog);
  fireEvent.click(dialog);
}

const shownDialog = () => screen.getByRole<HTMLDialogElement>("dialog", { name: "Terms of use" });

describe("TermsDialog", () => {
  it("shows the version and the whole text in an area the keyboard can scroll", () => {
    render(<TermsDialog />);
    const dialog = shownDialog();
    expect(dialog.open).toBe(true);
    expect(within(dialog).getByText(/^Version /)).toBeTruthy();
    const text = within(dialog).getByRole("region", { name: "Terms of use" });
    expect(text.tabIndex).toBe(0);
    for (const { heading } of copy.sections) expect(within(text).getByText(heading)).toBeTruthy();
  });

  it("to read: only a Close button, and it closes like the settings", () => {
    const onClose = vi.fn();
    render(<TermsDialog onClose={onClose} />);
    const dialog = shownDialog();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Close"]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    dialog.showModal();
    clickBeside(dialog);
    expect(dialog.open).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("without onClose: shows the actions instead, and stays open", () => {
    render(<TermsDialog intro="Please read" actions={<button>Go on</button>} />);
    const dialog = shownDialog();
    expect(screen.getByText("Please read")).toBeTruthy();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Go on"]);
    expect(dialog.getAttribute("closedby")).toBe("none");
    clickBeside(dialog);
    expect(dialog.open).toBe(true);
    dialog.close(); // By a browser that does not know `closedby`.
    expect(dialog.open).toBe(true);
  });
});
